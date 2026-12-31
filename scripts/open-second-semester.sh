#!/usr/bin/env bash
# Explicitly authorized first-to-second semester maintenance. No code change,
# no migration, no credential changes, no automatic restore over a live DB.
set -euo pipefail
umask 077
app=/opt/mars-planner
base=b4ea8ee7c2a474d451a3b3a9be6410725667f448
source="${1:-}"
confirm="${2:-}"
archive=/root/MARS_2026-2027_semester1_FINAL_20261229_170758
site=planner.nastianet.ru
die(){ echo "SECOND_SEMESTER_STOPPED: $*" >&2; exit 1; }
[[ $EUID -eq 0 && "$source" =~ ^[0-9a-f]{40}$ && "$confirm" = OPEN_SECOND_SEMESTER ]] || die "Explicit root authorization required"
cd "$app"
[[ "$(git branch --show-current)" = main && "$(git rev-parse HEAD)" = "$base" ]] || die "Unexpected installed revision"
git diff --quiet "$base" -- && git diff --cached --quiet || die "Tracked source has changes"
git merge-base --is-ancestor "$base" "$source" || die "Unexpected script revision"
git diff --quiet "$base" "$source" -- app public middleware.ts package.json package-lock.json || die "Unexpected runtime differences"
[[ -s .env.local && -s .next/BUILD_ID && -d node_modules && -s "$archive/PDF-manifest.json" && -s "$archive/SHA256SUMS" ]] || die "Missing installed build or downloaded archive manifest"
exec 9< "$app"
flock -n 9 || die "Another deployment is running"
exec 8>/root/mars-pdf-refresh.lock
flock -n 8 || die "Another export or refresh is running"
nodebin="$(command -v node)"
psql_db(){ local name="$1"; shift; runuser -u postgres -- psql -X -v ON_ERROR_STOP=1 -d "$name" "$@"; }
scalar(){ psql_db "$1" -Atc "$2"; }
check_pm2(){
 pm2 jlist | "$nodebin" -e 'const fs=require("fs");const list=JSON.parse(fs.readFileSync(0,"utf8")).filter(a=>a.name==="mars-planner");if(list.length!==1||list[0].pm2_env.status!=="online"||list[0].pm2_env.pm_cwd!=="/opt/mars-planner")process.exit(1);'
}
check_pm2 || die "Expected one running production service"
[[ "$(scalar mars_planner 'SELECT active_period_id FROM planner_period_state WHERE singleton;')" = "2026-2027-s1" ]] || die "First semester not active"
[[ "$(scalar mars_planner "SELECT count(*) FROM planner_submissions WHERE status='generating';")" = 0 ]] || die "PDF generation in progress"
[[ "$(df -Pk /root | awk 'NR==2 {print $4}')" -ge 1000000 ]] || die "Insufficient disk space for verified backup"
echo "VERIFYING PREVIOUSLY DOWNLOADED ARCHIVE..."
(cd "$archive"; sha256sum -c SHA256SUMS)
stamp="$(date -u +%Y%m%d_%H%M%S)"
backup="/root/mars-before-s2-$stamp"
mkdir -m 700 "$backup"
git show "$source:scripts/activate-second-semester.cjs" >"$backup/activate.cjs"
"$nodebin" --check "$backup/activate.cjs"
cp "$archive/PDF-manifest.json" "$backup/PDF-manifest.json"
cp "$archive/SHA256SUMS" "$backup/archive-SHA256SUMS"
verifydb="mars_planner_s2verify_$stamp"
stopped=0
succeeded=0
verify_created=0
cleanup(){
 local rc=$?
 trap - EXIT INT TERM HUP
 set +e
 if [[ "$verify_created" = 1 ]]; then
   psql_db postgres -c "REVOKE CONNECT ON DATABASE \"$verifydb\" FROM mars_app,PUBLIC" >/dev/null 2>&1 || true
   echo "ISOLATED_COPY_RETAINED_FOR_DIAGNOSIS: $verifydb"
 fi
 if [[ "$succeeded" = 0 && "$stopped" = 1 ]]; then
   local active
   active="$(scalar mars_planner 'SELECT active_period_id FROM planner_period_state WHERE singleton;' 2>/dev/null)"
   echo "CURRENT_DATABASE_PERIOD: ${active:-unknown}; backup=$backup"
   if [[ "$active" = "2026-2027-s1" || "$active" = "2026-2027-s2" ]]; then
     pm2 restart mars-planner || { echo "MANUAL_SERVICE_RECOVERY_REQUIRED"; exit 1; }
     echo "SERVICE_RESTARTED: no database restore performed"
   else
     echo "MANUAL_RECOVERY_REQUIRED: do not restore automatically"
   fi
 fi
 exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP
echo "MAINTENANCE_START: brief stop for final backup and verified rollover"
stopped=1
pm2 stop mars-planner >/dev/null
for i in $(seq 1 25); do
 if [[ -z "$(ss -H -ltn 'sport = :3000')" && "$(scalar postgres "SELECT count(*) FROM pg_stat_activity WHERE datname='mars_planner';")" = 0 ]]; then break; fi
 sleep 1
done
[[ -z "$(ss -H -ltn 'sport = :3000')" && "$(scalar postgres "SELECT count(*) FROM pg_stat_activity WHERE datname='mars_planner';")" = 0 ]] || die "Other database clients remain connected"
# The first check compares physical PDFs to the already downloaded archive and
# saves an exact private fingerprint of every planner/account/period table.
"$nodebin" --env-file=.env.local "$backup/activate.cjs" CHECK mars_planner "$archive" "$backup/fingerprint-before"
echo "CREATING FRESH PRE-TRANSITION DATABASE BACKUP..."
runuser -u postgres -- pg_dump -Fc -d mars_planner >"$backup/database.dump"
[[ -s "$backup/database.dump" ]] || die "Empty database backup"
(cd "$backup"; sha256sum database.dump > SHA256SUMS; sha256sum -c SHA256SUMS)
runuser -u postgres -- createdb --template=template0 "$verifydb"
verify_created=1
psql_db postgres -c "REVOKE CONNECT ON DATABASE \"$verifydb\" FROM PUBLIC; GRANT CONNECT ON DATABASE \"$verifydb\" TO mars_app;" >/dev/null
runuser -u postgres -- pg_restore --single-transaction --exit-on-error -d "$verifydb" <"$backup/database.dump"
echo "FRESH_RESTORE_OK: $verifydb"
# Same application role, same source and same exact assertions, but only
# in the isolated restore. No PDF bytes are changed by either transition.
"$nodebin" --env-file=.env.local "$backup/activate.cjs" TEST "$verifydb" "$archive" "$backup/fingerprint-before"
psql_db postgres -c "REVOKE CONNECT ON DATABASE \"$verifydb\" FROM mars_app,PUBLIC;" >/dev/null
runuser -u postgres -- dropdb "$verifydb"
verify_created=0
[[ "$(scalar postgres "SELECT count(*) FROM pg_stat_activity WHERE datname='mars_planner';")" = 0 ]] || die "New production database connections appeared"
echo "APPLYING VERIFIED TRANSITION TO PRODUCTION..."
"$nodebin" --env-file=.env.local "$backup/activate.cjs" APPLY mars_planner "$archive" "$backup/fingerprint-before"
[[ "$(scalar mars_planner 'SELECT active_period_id FROM planner_period_state WHERE singleton;')" = "2026-2027-s2" ]] || die "Unexpected active period"
pm2 restart mars-planner >/dev/null
probe=(curl --noproxy '*' --resolve "$site:443:127.0.0.1" --max-time 4 -fsS)
ready=0
for i in $(seq 1 30); do
 if "${probe[@]}" "https://$site/" -o "$backup/home.html" 2>/dev/null && grep -Fq 'action="/api/auth/form"' "$backup/home.html"; then ready=1;break;fi
 sleep 1
done
[[ "$ready" = 1 ]] || die "Site failed the HTTPS probe; database remains switched, do not restore"
for audience in middle senior; do
 "${probe[@]}" "https://$site/api/spread-assignments?audience=$audience" |
 "$nodebin" -e 'const fs=require("fs");const a=JSON.parse(fs.readFileSync(0,"utf8"));if(!a.ok||a.assignments.length!==Number(process.argv[1])||a.assignments.some(x=>x.visible!==false))process.exit(1);' "$([[ "$audience" = middle ]] && echo 38 || echo 45)" || die "Live spread API check failed"
done
check_pm2 || die "Process is not online"
pm2 save >/dev/null
succeeded=1
echo "FIRST_SEMESTER_ARCHIVED: 2026-2027-s1"
echo "SECOND_SEMESTER_ACTIVE: 2026-2027-s2"
echo "VERIFIED_BACKUP: $backup/database.dump"
echo "SECOND_SEMESTER_OPENED_PASS"
