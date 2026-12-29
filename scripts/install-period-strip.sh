#!/usr/bin/env bash
# UI-only patch: stage, browser-test with synthetic context, then install.
# No schema, roster, content, PDF, or period-state updates.
set -euo pipefail
umask 077
app=/opt/mars-planner
base=12f1bdaceb95ed88c725def8214e4e8cdc9a9ac1
target="${1:-}"
testdb="${2:-}"
site=planner.nastianet.ru
die(){ echo "PERIOD_STRIP_INSTALL_STOPPED: $*" >&2; exit 1; }
[[ $EUID -eq 0 && "$target" =~ ^[0-9a-f]{40}$ && "$testdb" =~ ^mars_planner_periods_test_[0-9]{8}_[0-9]{6}$ ]] || die "Expected root, pinned commit and isolated test database"
cd "$app"
exec 9< "$app"
flock -n 9 || die "Another deployment is running"
[[ "$(git branch --show-current)" = main && "$(git rev-parse HEAD)" = "$base" ]] || die "Unexpected installed revision"
git diff --quiet "$base" -- && git diff --cached --quiet || die "Tracked source has changes"
git merge-base --is-ancestor "$base" "$target" || die "Not a fast-forward"
# Only these runtime sources may differ from the installed application.
[[ "$(git diff --name-only "$base" "$target" -- app public middleware.ts package.json package-lock.json tsconfig.json next.config.js next.config.mjs)" = $'app/components/PeriodRuntime.tsx\napp/globals.css' ]] || die "Unexpected application changes"
[[ -s .next/BUILD_ID && -s .env.local && -d node_modules ]] || die "Missing installed build"
scalar(){ runuser -u postgres -- psql -X -At -v ON_ERROR_STOP=1 -d "$1" -c "$2"; }
[[ "$(scalar mars_planner 'SELECT active_period_id FROM planner_period_state WHERE singleton;')" = "2026-2027-s1" ]] || die "First semester not active"
[[ "$(scalar "$testdb" 'SELECT count(*) FROM planner_periods;')" = 2 ]] || die "Isolated database unavailable"
mem="$(awk '/MemAvailable:/ {print $2}' /proc/meminfo)"
disk="$(df -Pk /opt | awk 'NR==2 {print $4}')"
((mem>=1800000 && disk>=3000000)) || die "Not enough available RAM or disk"
nodebin="$(command -v node)"
check_pm2(){
 pm2 jlist | "$nodebin" -e 'const fs=require("fs");const list=JSON.parse(fs.readFileSync(0,"utf8")).filter(a=>a.name==="mars-planner");if(list.length!==1||list[0].pm2_env.status!=="online"||list[0].pm2_env.pm_cwd!=="/opt/mars-planner")process.exit(1);'
}
check_pm2 || die "Expected one running production service"
release="$(mktemp -d /opt/mars-strip-release.XXXXXXXX)"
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
echo "BUILDING COMPACT UI (production stays online)..."
(
 cd "$build"
 runuser -u postgres -- env -i HOME=/var/lib/postgresql PATH=/usr/local/bin:/usr/bin:/bin PGHOST=/var/run/postgresql PGUSER=postgres PGDATABASE="$testdb" NEXT_TELEMETRY_DISABLED=1 NODE_OPTIONS=--max-old-space-size=1536 MARS_INTERNAL_ORIGIN=http://127.0.0.1:3000 nice -n 10 "$nodebin" node_modules/next/dist/bin/next build
) >"$release/build.log" 2>&1 || { tail -n 20 "$release/build.log"; die "Separate build failed"; }
[[ -s "$build/.next/BUILD_ID" ]] || die "Build incomplete"
echo "UI_BUILD_OK"
# Chromium runs using the same root context as the production PDF generator.
# Synthetic content uses the actual component and stylesheet, no site access.
check="$release/check"
mkdir -m 700 "$check"
git archive "$target" app/components/PeriodRuntime.tsx app/lib/period-client.ts app/globals.css scripts/tests/period-strip.cjs | tar -xf - -C "$check"
ln -s "$app/node_modules" "$check/node_modules"
(
 cd "$check"
 env -u DATABASE_URL -u PGDATABASE -u PGUSER -u PGPASSWORD -u MARS_PDF_SECRET_FILE HOME=/root timeout 120s "$nodebin" scripts/tests/period-strip.cjs
)
# The running service has not been changed until this point.
[[ "$(git rev-parse HEAD)" = "$base" ]] && git diff --quiet "$base" -- || die "Installed source changed"
[[ "$(scalar mars_planner 'SELECT active_period_id FROM planner_period_state WHERE singleton;')" = "2026-2027-s1" ]] || die "Active period changed"
[[ "$(scalar mars_planner "SELECT count(*) FROM planner_submissions WHERE status='generating';")" = 0 ]] || die "PDF generation in progress; wait before restart"
check_pm2 || die "Process changed"
tar -C "$app/.next/static" -cf - . | tar -C "$build/.next/static" --skip-old-files -xf -
echo "INSTALLING COMPACT UI: short service restart"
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
pm2 save >/dev/null
succeeded=1
echo "COMPACT_PERIOD_STRIP_INSTALLED: $(git rev-parse HEAD)"
echo "FIRST_SEMESTER_ACTIVE: 2026-2027-s1"
echo "PERIOD_STRIP_INSTALL_PASS"
