#!/usr/bin/env bash
# Explicitly authorized maintenance. Stops only mars-planner, backs up the
# current DB + all storage, verifies a fresh restore and the migration, then
# installs the already built version. DOES NOT switch the active semester.
set -euo pipefail
umask 077
app=/opt/mars-planner
release="${1:-}"
confirm="${2:-}"
base=98342eb8b2af19ea4249b885db9316780991b522
target=12f1bdaceb95ed88c725def8214e4e8cdc9a9ac1
db=mars_planner
site=planner.nastianet.ru
die(){ echo "INSTALL_STOPPED: $*" >&2; exit 1; }
[[ $EUID -eq 0 && "$confirm" = INSTALL_KEEP_SEMESTER_ONE ]] || die "Explicit confirmation required: INSTALL_KEEP_SEMESTER_ONE"
[[ "$release" =~ ^/opt/mars-period-release\.[A-Za-z0-9]+$ && -d "$release" && "$(realpath "$release")" = "$release" && "$(stat -c '%U' "$release")" = root ]] || die "Invalid prepared release directory"
[[ "$(cat "$release/base")" = "$base" && "$(cat "$release/target")" = "$target" ]] || die "Unexpected prepared release revision"
sha256sum -c "$release/build-id.sha256" >/dev/null || die "Prepared build ID changed"
[[ -s "$release/build/.next/BUILD_ID" && ! -e "$release/previous.next" ]] || die "Missing or already used release"
cd "$app"
[[ "$(git branch --show-current)" = main && "$(git rev-parse HEAD)" = "$base" ]] || die "Unexpected installed revision"
git diff --quiet "$base" -- && git diff --cached --quiet || die "Tracked working tree changes"
git merge-base --is-ancestor "$base" "$target" || die "Release is not fast-forward"
[[ -s .next/BUILD_ID && -s .env.local && -d storage/submissions ]] || die "Missing production files"
exec 9< "$app"
flock -n 9 || die "Another deployment is running"
psql_db(){ local name="$1"; shift; runuser -u postgres -- psql -X -v ON_ERROR_STOP=1 -d "$name" "$@"; }
scalar(){ psql_db "$1" -Atc "$2"; }
state(){ scalar "$db" "SELECT CASE WHEN to_regclass('public.planner_period_state') IS NULL THEN 'legacy' ELSE 'migrated' END"; }
[[ "$(state)" = legacy ]] || die "Database already migrated"
[[ "$(scalar "$db" "SELECT count(*) FROM users WHERE is_active")" = 78 ]] || die "Active roster no longer matches checked baseline"
[[ "$(scalar "$db" "SELECT count(*) FROM planner_submissions WHERE status='generating'")" = 0 ]] || die "A PDF job is running; retry after it finishes"
disk="$(df -Pk /opt | awk 'NR==2 {print $4}')"
store="$(du -sk storage | awk '{print $1}')"
((disk>=store+5000000)) || die "Not enough space for fresh backup"
pm2 jlist | node -e 'const fs=require("fs");const list=JSON.parse(fs.readFileSync(0,"utf8")).filter(a=>a.name==="mars-planner");if(list.length!==1||list[0].pm2_env.status!=="online"||list[0].pm2_env.pm_cwd!=="/opt/mars-planner")process.exit(1);' || die "Production process is not in the expected state"
stamp="$(date -u +%Y%m%d_%H%M%S)"
backup="/root/mars-before-periods-$stamp"
mkdir -m 700 "$backup"
printf '%s\n' "$base" >"$backup/old-commit"
printf '%s\n' "$target" >"$backup/new-commit"
install -m 600 .env.local "$backup/env.local.before"
verifydb="mars_planner_periods_verify_$stamp"
stopped=0
committed=0
started=0
succeeded=0
cleanup(){
 local rc=$?
 trap - EXIT INT TERM HUP
 if [[ "$succeeded" = 1 || "$stopped" = 0 ]]; then exit "$rc"; fi
 set +e
 local actual
 actual="$(state 2>/dev/null)"
 if [[ "$actual" = legacy && "$committed" = 0 && "$started" = 0 ]]; then
   # Only rollback when the legacy DB is intact and no new service was started.
   echo "LEGACY_DATABASE_INTACT: restoring previous application if needed"
   if [[ "$(git rev-parse HEAD)" != "$base" ]]; then
     git reset --keep "$base" || { echo "MANUAL_RECOVERY_REQUIRED: old source"; exit 1; }
   fi
   if [[ -d "$release/previous.next" ]]; then
     if [[ -e "$app/.next" ]]; then mv "$app/.next" "$release/failed.next" || exit 1; fi
     mv "$release/previous.next" "$app/.next" || exit 1
   fi
   pm2 restart mars-planner || { echo "MANUAL_RECOVERY_REQUIRED: restarting old app"; exit 1; }
   echo "ORIGINAL_SERVICE_RESTARTED: no database rollback needed"
 else
   # Once the new DB exists, never automatically restore a dump over possible
   # new real answers. Preserve both old backup and new DB, diagnose first.
   echo "RECOVERY_REQUIRED: do NOT restore or reset the database automatically."
   echo "Database state: ${actual:-unknown}; release=$release; backup=$backup"
   echo "The old build and full backup remain available."
 fi
 exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP
echo "MAINTENANCE_START: first semester remains active; backup=$backup"
stopped=1
pm2 stop mars-planner >/dev/null
# Wait for the process and its pool connections to disappear. Never terminate
# an unrelated PostgreSQL client or proceed with concurrent writes.
for i in $(seq 1 25); do
 if [[ -z "$(ss -H -ltn 'sport = :3000')" && "$(scalar postgres "SELECT count(*) FROM pg_stat_activity WHERE datname='$db';")" = 0 ]]; then break; fi
 sleep 1
done
[[ -z "$(ss -H -ltn 'sport = :3000')" && "$(scalar postgres "SELECT count(*) FROM pg_stat_activity WHERE datname='$db';")" = 0 ]] || die "Production app/database still has active connections"
[[ "$(scalar "$db" "SELECT count(*) FROM planner_submissions WHERE status='generating'")" = 0 ]] || die "PDF generation started before maintenance"
[[ "$(scalar "$db" "SELECT count(*) FROM users u JOIN planner_submissions s ON s.student_id=u.student_id AND s.planner_type=u.planner_type WHERE u.is_active AND s.status='submitted'")" = 78 ]] || die "Submitted roster changed"
echo "CREATING FRESH DATABASE AND STORAGE BACKUP..."
runuser -u postgres -- pg_dump -Fc -d "$db" >"$backup/database.dump"
[[ -s "$backup/database.dump" ]] || die "Database backup empty"
tar -czf "$backup/storage.tar.gz" -C "$app" storage
tar -tzf "$backup/storage.tar.gz" >/dev/null
runuser -u postgres -- pg_restore -l <"$backup/database.dump" >"$backup/database.toc"
[[ -s "$backup/database.toc" ]] || die "Backup table of contents empty"
(
 cd "$backup"
 sha256sum database.dump storage.tar.gz > SHA256SUMS
 sha256sum -c SHA256SUMS
)
echo "FRESH_BACKUP_OK: $backup"
# Record complete row fingerprints without disclosing names, password hashes,
# answers, attachments or session tokens. Exclude only the new period_id.
tables=(planner_entries planner_attachments planner_submissions tutor_comments tutor_spread_reviews student_planner_access spread_assignments spread_text_overrides calendar_events staff_student_assignments users staff_users admins sessions staff_sessions admin_sessions)
fingerprints(){
 local name="$1" t
 for t in "${tables[@]}"; do
   psql_db "$name" -At -F '|' -c "SELECT '$t',count(*),md5(COALESCE(string_agg(h,'' ORDER BY h),'')) FROM (SELECT md5((to_jsonb(x)-'period_id')::text) AS h FROM $t x) f;"
 done
}
fingerprints "$db" >"$backup/fingerprint-before"
# Verify a real restore of the NEW backup in a unique, closed test database.
# Preserve object owners and ACLs here, unlike the earlier synthetic copy.
runuser -u postgres -- createdb --template=template0 "$verifydb"
psql_db postgres -c "REVOKE CONNECT ON DATABASE \"$verifydb\" FROM PUBLIC;" >/dev/null
runuser -u postgres -- pg_restore --single-transaction --exit-on-error -d "$verifydb" <"$backup/database.dump"
fingerprints "$verifydb" >"$backup/fingerprint-restored"
cmp -s "$backup/fingerprint-before" "$backup/fingerprint-restored" || die "Fresh restored rows do not match production"
echo "FRESH_RESTORE_OK: $verifydb"
# Run the pinned migration with its COMMIT replaced by assertions, so a row
# difference, missing grant, or wrong active semester rolls back atomically.
git show "$target:scripts/004_planner_periods.sql" >"$backup/migration-original.sql"
[[ "$(tail -n 1 "$backup/migration-original.sql")" = "COMMIT;" ]] || die "Unexpected migration end"
sed '$d' "$backup/migration-original.sql" >"$backup/migration-checked.sql"
cat >>"$backup/migration-checked.sql" <<'SQL'
DO $verify$
DECLARE actual_n bigint; actual_digest text;
BEGIN
SQL
while IFS='|' read -r t n h; do
 [[ "$t" =~ ^[a-z_]+$ && "$n" =~ ^[0-9]+$ && "$h" =~ ^[a-f0-9]{32}$ ]] || die "Invalid private verification row"
 printf "SELECT count(*),md5(COALESCE(string_agg(f.h,'' ORDER BY f.h),'')) INTO actual_n,actual_digest FROM (SELECT md5((to_jsonb(x)-'period_id')::text) AS h FROM %s x) f;\n" "$t" >>"$backup/migration-checked.sql"
 printf "IF actual_n<>%s OR actual_digest<>'%s' THEN RAISE EXCEPTION 'Row verification failed: %s'; END IF;\n" "$n" "$h" "$t" >>"$backup/migration-checked.sql"
done <"$backup/fingerprint-before"
cat >>"$backup/migration-checked.sql" <<'SQL'
IF (SELECT active_period_id FROM planner_period_state WHERE singleton) IS DISTINCT FROM '2026-2027-s1' THEN RAISE EXCEPTION 'Unexpected active period'; END IF;
IF (SELECT count(*) FROM planner_periods) <> 1 THEN RAISE EXCEPTION 'Unexpected number of periods'; END IF;
IF (SELECT count(*) FROM planner_period_students WHERE period_id='2026-2027-s1' AND is_active) <> 78 THEN RAISE EXCEPTION 'Unexpected migrated roster'; END IF;
IF EXISTS (
  SELECT 1 FROM (VALUES
    ('planner_period_state','SELECT'),('planner_period_state','UPDATE'),
    ('planner_periods','SELECT'),('planner_periods','INSERT'),('planner_periods','UPDATE'),
    ('planner_period_students','SELECT'),('planner_period_students','INSERT'),('planner_period_students','UPDATE'),
    ('planner_period_staff','SELECT'),('planner_period_staff','INSERT'),('planner_period_staff','UPDATE')
  ) v(table_name,privilege_name)
  WHERE NOT has_table_privilege('mars_app',table_name,privilege_name)
) THEN RAISE EXCEPTION 'App role lacks period-table access'; END IF;
END $verify$;
COMMIT;
SQL
# Apply and check on the verified restore first. Test the actual app role's
# period-state lock and a reversible write in that copy, not production.
psql_db "$verifydb" <"$backup/migration-checked.sql" >"$backup/verify-migration.log" 2>&1 || { tail -n 15 "$backup/verify-migration.log"; die "Fresh restored DB migration failed"; }
psql_db "$verifydb" >"$backup/verify-role.log" <<'SQL'
BEGIN;
SET LOCAL ROLE mars_app;
SELECT active_period_id FROM planner_period_state WHERE singleton FOR SHARE;
SELECT set_config('mars.request_period','2026-2027-s1',true),set_config('mars.write_period','2026-2027-s1',true);
UPDATE spread_assignments SET visible=visible WHERE period_id=mars_request_period() AND audience='middle' AND page_number=1;
SELECT count(*) FROM planner_entries WHERE period_id=mars_request_period();
ROLLBACK;
SQL
echo "FRESH_COPY_MIGRATION_AND_APP_ROLE_OK"
# Preserve immutable assets from old tabs. These clients cannot write
# without the period/actor headers, but their existing bundles still load.
tar -C "$app/.next/static" -cf - . | tar -C "$release/build/.next/static" --skip-old-files -xf -
# Install code and build BEFORE DB migration, while production is stopped.
# If the checked SQL fails, cleanup restores source/build and restarts legacy.
git merge --ff-only "$target" >/dev/null
mv "$app/.next" "$release/previous.next"
mv "$release/build/.next" "$app/.next"
[[ -s "$app/.next/BUILD_ID" && "$(git rev-parse HEAD)" = "$target" ]] || die "Prepared build/source not installed"
# Ensure no new database client has started since the backup check.
[[ "$(scalar postgres "SELECT count(*) FROM pg_stat_activity WHERE datname='$db';")" = 0 ]] || die "New DB connection appeared during maintenance"
psql_db "$db" <"$backup/migration-checked.sql" >"$backup/production-migration.log" 2>&1 || { tail -n 15 "$backup/production-migration.log"; die "Production migration failed"; }
committed=1
[[ "$(scalar "$db" "SELECT active_period_id FROM planner_period_state WHERE singleton")" = "2026-2027-s1" ]] || die "Unexpected active period after migration"
echo "PRODUCTION_MIGRATION_OK: 78 original planners; active semester 1"
# From this point, a live user may write. Do not do any automated DB rollback.
started=1
pm2 restart mars-planner >/dev/null
ready=0
for attempt in $(seq 1 30); do
 if curl --noproxy '*' --resolve "$site:443:127.0.0.1" --max-time 3 -fsS "https://$site/" -o "$backup/home.html" 2>/dev/null && grep -Fq 'action="/api/auth/form"' "$backup/home.html"; then ready=1;break;fi
 sleep 1
done
[[ "$ready" = 1 ]] || die "New application did not pass initial HTTPS probe"
for audience in middle senior; do
 curl --noproxy '*' --resolve "$site:443:127.0.0.1" --max-time 8 -fsS "https://$site/api/spread-assignments?audience=$audience" |
   node -e 'const fs=require("fs");const a=JSON.parse(fs.readFileSync(0,"utf8"));if(!a.ok||a.assignments.length!==Number(process.argv[1]))process.exit(1);' "$([[ "$audience" = middle ]] && echo 38 || echo 45)" || die "Live spread API check failed"
done
pm2 save >/dev/null
succeeded=1
echo "PRODUCTION_RELEASE_INSTALLED: $(git rev-parse HEAD)"
echo "FIRST_SEMESTER_ACTIVE: 2026-2027-s1 (switching remains disabled)"
echo "BACKUP_AND_VERIFIED_RESTORE: $backup | $verifydb"
echo "PRODUCTION_INSTALL_PASS"
