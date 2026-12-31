#!/usr/bin/env bash
# UI-only patch: test removal of expand overlay in an isolated clone, then build and install.
# No schema, roster, content, PDF, or period-state updates.
set -euo pipefail
umask 077
app=/opt/mars-planner
base=66d18474200fc6bc12d95f7706856873ab7b12b1
layout_commit=44232ad5a88a5a70741b81011ef8f07866a6a563
target="${1:-}"
testdb="${2:-}"
confirm="${3:-}"
site=planner.nastianet.ru
die(){ echo "NO_EXPAND_INSTALL_STOPPED: $*" >&2; exit 1; }
[[ $EUID -eq 0 && "$target" =~ ^[0-9a-f]{40}$ && "$testdb" =~ ^mars_planner_periods_test_[0-9]{8}_[0-9]{6}$ && "$confirm" = INSTALL_REMOVE_SPREAD_EXPAND ]] || die "Expected root, approved tested commit, isolated test database and explicit install confirmation"
cd "$app"
exec 9< "$app"
flock -n 9 || die "Another deployment is running"
exec 8>/root/mars-pdf-refresh.lock
flock -n 8 || die "Another export or refresh is running"
[[ "$(git branch --show-current)" = main && "$(git rev-parse HEAD)" = "$base" ]] || die "Unexpected installed revision"
git diff --quiet "$base" -- && git diff --cached --quiet || die "Tracked source has changes"
git merge-base --is-ancestor "$base" "$target" || die "Not a fast-forward"
# Only these runtime sources may differ from the installed application.
[[ "$(git diff --name-only "$base" "$target" -- app public middleware.ts package.json package-lock.json tsconfig.json next.config.js next.config.mjs)" = app/layout.tsx ]] || die "Unexpected application changes"
[[ -s .next/BUILD_ID && -s .env.local && -d node_modules ]] || die "Missing installed build"
scalar(){ runuser -u postgres -- psql -X -At -v ON_ERROR_STOP=1 -d "$1" -c "$2"; }
[[ "$(scalar mars_planner 'SELECT active_period_id FROM planner_period_state WHERE singleton;')" = "2026-2027-s2" ]] || die "Second semester not active"
[[ "$(scalar mars_planner "SELECT count(*) FROM planner_submissions WHERE status='generating';")" = 0 ]] || die "PDF generation in progress; wait before restart"
[[ "$(scalar "$testdb" 'SELECT active_period_id FROM planner_period_state WHERE singleton;')" = "2026-2027-s2" ]] || die "Isolated database unavailable or wrong period"
# The runtime change must be the exact reviewed layout; all other paths
# outside the three new scripts must match production.
git merge-base --is-ancestor "$layout_commit" "$target" || die "Unexpected layout revision"
[[ "$(git rev-parse "$target:app/layout.tsx")" = "$(git rev-parse "$layout_commit:app/layout.tsx")" ]] || die "Layout content mismatch"
expected=$'app/layout.tsx\nscripts/check-no-expand.sh\nscripts/install-remove-spread-expand.sh\nscripts/tests/no-expand-browser.cjs'
[[ "$(git diff --name-only "$base" "$target")" = "$expected" ]] || die "Unexpected release changes"
testlog="$(mktemp /root/mars-no-expand-check.XXXXXXXX.log)"
echo "CHECKING SPREADS ON A DISPOSABLE DATABASE (production stays online)..."
bash <(git show "$target:scripts/check-no-expand.sh") "$target" "$testdb" | tee "$testlog"
grep -Fxq 'NO_EXPAND_TEST_PASS' "$testlog" || die "Isolated browser check did not pass"
tested="$(awk '/^ISOLATED CODE AND PDF: / {print $5}' "$testlog")"
# Verify the existing tested artifact matches the pinned application exactly.
[[ "$tested" =~ ^/var/tmp/mars-browser-check\.[A-Za-z0-9]+$ && -d "$tested" && "$(realpath "$tested")" = "$tested" && "$(stat -c '%U' "$tested")" = postgres ]] || die "Invalid isolated browser-tested directory"
[[ -s "$tested/.next/BUILD_ID" && -s "$tested/no-expand-tested" && "$(cat "$tested/no-expand-tested")" = "$target" ]] || die "Missing isolated build or browser-test receipt"
while IFS= read -r -d '' item; do
 meta="${item%%$'\t'*}"; file="${item#*$'\t'}"; sha="${meta##* }"
 [[ -f "$tested/$file" && "$(git hash-object --no-filters "$tested/$file")" = "$sha" ]] || die "Tested source mismatch: $file"
done < <(git ls-tree -rz "$target" -- app public middleware.ts package.json package-lock.json)
echo "APPROVED_TEST_BUILD_VERIFIED"
mem="$(awk '/MemAvailable:/ {print $2}' /proc/meminfo)"
disk="$(df -Pk /opt | awk 'NR==2 {print $4}')"
((mem>=1800000 && disk>=3000000)) || die "Not enough available RAM or disk"
nodebin="$(command -v node)"
check_pm2(){
 pm2 jlist | "$nodebin" -e 'const fs=require("fs");const list=JSON.parse(fs.readFileSync(0,"utf8")).filter(a=>a.name==="mars-planner");if(list.length!==1||list[0].pm2_env.status!=="online"||list[0].pm2_env.pm_cwd!=="/opt/mars-planner")process.exit(1);'
}
check_pm2 || die "Expected one running production service"
release="$(mktemp -d /opt/mars-no-expand-release.XXXXXXXX)"
chmod 711 "$release"
build="$release/build"
mkdir "$build"
stopped=0
succeeded=0
cleanup(){
 local rc=$?
 trap - EXIT INT TERM HUP
 set +e
 chmod 700 "$release"
 if [[ "$succeeded" = 0 && "$stopped" = 1 ]]; then
   echo "RESTORING PREVIOUS UI BUILD"
   pm2 stop mars-planner >/dev/null 2>&1
   if [[ "$(git rev-parse HEAD)" != "$base" ]]; then git reset --keep "$base" || { echo "MANUAL_RECOVERY_REQUIRED: old source"; exit 1; }; fi
   if [[ -d "$release/previous.next" ]]; then
     if [[ -e "$app/.next" ]]; then mv "$app/.next" "$release/failed.next" || exit 1; fi
     mv "$release/previous.next" "$app/.next" || exit 1
   fi
   pm2 restart mars-planner || { echo "MANUAL_RECOVERY_REQUIRED: old service"; exit 1; }
   echo "PREVIOUS_UI_RESTARTED: database untouched"
 fi
 exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP
git archive "$target" | tar -xf - -C "$build"
cp -a --reflink=auto "$app/node_modules" "$build/node_modules"
[[ ! -e "$build/next.config.js" && ! -e "$build/next.config.mjs" ]] || die "Unexpected Next configuration"
printf '%s\n' 'module.exports = {experimental:{cpus:1,workerThreads:false}};' >"$build/next.config.js"
chown -R postgres:postgres "$build"
echo "BUILDING SPREAD FIX FOR PRODUCTION (production stays online)..."
(
 cd "$build"
 runuser -u postgres -- env -i HOME=/var/lib/postgresql PATH=/usr/local/bin:/usr/bin:/bin PGHOST=/var/run/postgresql PGUSER=postgres PGDATABASE="$testdb" NEXT_TELEMETRY_DISABLED=1 NODE_OPTIONS=--max-old-space-size=1536 MARS_INTERNAL_ORIGIN=http://127.0.0.1:3000 nice -n 10 "$nodebin" node_modules/next/dist/bin/next build
) >"$release/build.log" 2>&1 || { tail -n 20 "$release/build.log"; die "Separate build failed"; }
[[ -s "$build/.next/BUILD_ID" ]] || die "Build incomplete"
echo "UI_BUILD_OK"
# Run the pinned pure model test again against the production-target build.
(
 cd "$build"
 runuser -u postgres -- env -i HOME=/var/lib/postgresql PATH=/usr/local/bin:/usr/bin:/bin "$nodebin" scripts/tests/middle-cabinet-model.cjs
)
# Store a fresh private snapshot before the code switch. This is a precaution,
# not a migration or a rollback plan for the database; never restore it automatically.
backup="/root/mars-before-no-expand-$(date -u +%Y%m%d_%H%M%S)"
mkdir -m 700 "$backup"
runuser -u postgres -- pg_dump -Fc -d mars_planner >"$backup/database.dump"
[[ -s "$backup/database.dump" ]] || die "Empty database backup"
(cd "$backup"; sha256sum database.dump > SHA256SUMS; sha256sum -c SHA256SUMS)
runuser -u postgres -- pg_restore -l <"$backup/database.dump" >/dev/null || die "Invalid database backup"
echo "FRESH_PRIVATE_BACKUP_OK: $backup"
# The running service has not been changed until this point.
[[ "$(git rev-parse HEAD)" = "$base" ]] && git diff --quiet "$base" -- || die "Installed source changed"
[[ "$(scalar mars_planner 'SELECT active_period_id FROM planner_period_state WHERE singleton;')" = "2026-2027-s2" ]] || die "Active period changed"
[[ "$(scalar mars_planner "SELECT count(*) FROM planner_submissions WHERE status='generating';")" = 0 ]] || die "PDF generation in progress; wait before restart"
check_pm2 || die "Process changed"
tar -C "$app/.next/static" -cf - . | tar -C "$build/.next/static" --skip-old-files -xf -
echo "REMOVING SPREAD EXPANSION: short service restart"
stopped=1
pm2 stop mars-planner >/dev/null
for i in $(seq 1 20); do
 [[ -z "$(ss -H -ltn 'sport = :3000')" ]] && break
 sleep 1
done
[[ -z "$(ss -H -ltn 'sport = :3000')" ]] || die "Old service still listening"
[[ "$(scalar mars_planner "SELECT count(*) FROM planner_submissions WHERE status='generating';")" = 0 ]] || die "PDF generation began before restart"
git merge --ff-only "$target" >/dev/null
mv "$app/.next" "$release/previous.next"
mv "$build/.next" "$app/.next"
pm2 restart mars-planner >/dev/null
probe=(curl --noproxy '*' --resolve "$site:443:127.0.0.1" --max-time 4 -fsS)
ready=0
for i in $(seq 1 30); do
 if "${probe[@]}" "https://$site/" -o "$release/home.html" 2>/dev/null && grep -Fq 'action="/api/auth/form"' "$release/home.html"; then ready=1;break;fi
 sleep 1
done
[[ "$ready" = 1 ]] || die "HTTPS probe failed"
for audience in middle senior; do
 "${probe[@]}" "https://$site/api/spread-assignments?audience=$audience" |
 "$nodebin" -e 'const fs=require("fs");const a=JSON.parse(fs.readFileSync(0,"utf8"));if(!a.ok||a.assignments.length!==Number(process.argv[1]))process.exit(1);' "$([[ "$audience" = middle ]] && echo 38 || echo 45)" || die "Live spread API check failed"
done
# Anonymous server-rendered shells only; do not create or alter any production account.
"${probe[@]}" "https://$site/student" -o "$release/student.html"
grep -Fq 'data-middle-view="home"' "$release/student.html" || die "New cabinet HTML probe failed"
"${probe[@]}" "https://$site/student?view=planner" -o "$release/planner.html"
grep -Fq 'data-middle-view="planner"' "$release/planner.html" || die "New route-list HTML probe failed"
[[ "$(scalar mars_planner 'SELECT active_period_id FROM planner_period_state WHERE singleton;')" = "2026-2027-s2" ]] || die "Unexpected academic period"
check_pm2 || die "Production process is not online"
pm2 save >/dev/null
succeeded=1
echo "NO_EXPAND_INSTALLED: $(git rev-parse HEAD)"
echo "SECOND_SEMESTER_ACTIVE: 2026-2027-s2"
echo "ROLLBACK_BUILD: $release/previous.next"
echo "DATABASE_BACKUP: $backup/database.dump"
echo "NO_EXPAND_INSTALL_PASS"

