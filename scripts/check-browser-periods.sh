#!/usr/bin/env bash
# Run as root; uses only the explicitly named disposable migrated database.
set -euo pipefail
umask 077
app=/opt/mars-planner
commit="${1:-}"
db="${2:-}"
[[ $EUID -eq 0 ]] || { echo "Run from root console"; exit 1; }
[[ "$commit" =~ ^[0-9a-f]{40}$ && "$db" =~ ^mars_planner_periods_test_[0-9]{8}_[0-9]{6}$ ]] || { echo "Refusing: expected pinned commit and isolated DB name"; exit 1; }
git -C "$app" cat-file -e "$commit^{commit}"
test -d "$app/node_modules"
nodebin="$(command -v node)"
chromium="$(command -v chromium-browser || command -v chromium)"
command -v gs >/dev/null
if [[ -n "$(ss -H -ltn 'sport = :3107')" ]]; then echo "Test port 3107 already occupied; stopped"; exit 1; fi
mem="$(awk '/MemAvailable:/ {print $2}' /proc/meminfo)"
disk="$(df -Pk /var/tmp | awk 'NR==2 {print $4}')"
if ((mem<2000000 || disk<5000000)); then echo "Not enough available RAM or disk for safe isolated build; stopped"; exit 1; fi
active="$(runuser -u postgres -- psql -X -At -v ON_ERROR_STOP=1 -d "$db" -c 'SELECT active_period_id FROM planner_period_state WHERE singleton;')"
[[ "$active" = 2026-2027-s2 ]] || { echo "Expected restored test database in semester 2; stopped"; exit 1; }
work="$(mktemp -d /var/tmp/mars-browser-check.XXXXXXXX)"
chmod 700 "$work"
echo "TEST DATABASE: $db"
echo "ISOLATED CODE AND PDF: $work"
git -C "$app" archive "$commit" | tar -xf - -C "$work"
# Copy dependencies, do not modify production node_modules.
cp -a --reflink=auto "$app/node_modules" "$work/node_modules"
# Build only one worker (production server has 2 cores/4 GB RAM). This
# staging-only config is not committed and is not copied to production.
if [[ -e "$work/next.config.js" || -e "$work/next.config.mjs" ]]; then echo "Unexpected Next configuration; stopped"; exit 1; fi
printf '%s\n' 'module.exports = {experimental:{cpus:1,workerThreads:false}};' >"$work/next.config.js"
mkdir "$work/submissions"
"$nodebin" -e 'process.stdout.write(require("crypto").randomBytes(32).toString("hex"))' >"$work/pdf-secret"
chmod 600 "$work/pdf-secret"
chown -R postgres:postgres "$work"
cd "$work"
origin=http://127.0.0.1:3107
# Clean environment: no real .env.local, no production URL or production secret.
envargs=(HOME=/var/lib/postgresql PATH=/usr/local/bin:/usr/bin:/bin PGHOST=/var/run/postgresql PGUSER=postgres PGDATABASE="$db" NEXT_TELEMETRY_DISABLED=1 NODE_OPTIONS=--max-old-space-size=1536 MARS_INTERNAL_ORIGIN="$origin" MARS_PDF_ORIGIN="$origin" MARS_SUBMISSIONS_DIR="$work/submissions" MARS_PDF_SECRET_FILE="$work/pdf-secret" MARS_CHROMIUM_PATH="$chromium")
echo "BUILDING TEST VERSION (may take a few minutes)..."
if ! runuser -u postgres -- env -i "${envargs[@]}" nice -n 10 "$nodebin" node_modules/next/dist/bin/next build >"$work/build.log" 2>&1; then
  echo "TEST BUILD FAILED; last build lines (not a production error):"
  tail -n 18 "$work/build.log"
  exit 1
fi
echo "TEST_BUILD_OK"
# Never start via PM2 or change the existing nginx configuration.
runuser -u postgres -- env -i "${envargs[@]}" nice -n 10 "$nodebin" node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3107 >"$work/server.log" 2>&1 &
server=$!
cleanup(){ kill "$server" 2>/dev/null || true; wait "$server" 2>/dev/null || true; }
trap cleanup EXIT
for i in $(seq 1 45); do
  if curl --noproxy '*' -fsS --max-time 2 "$origin/" >/dev/null 2>&1; then break; fi
  if ! kill -0 "$server" 2>/dev/null; then echo "TEST SERVER FAILED (see log in isolated directory)"; exit 1; fi
  sleep 1
done
curl --noproxy '*' -fsS --max-time 5 "$origin/" >/dev/null
echo "ISOLATED_SERVER_OK"
runuser -u postgres -- env -i "${envargs[@]}" nice -n 10 "$nodebin" scripts/tests/browser-periods.cjs
echo "TEST COMPLETE: original production service was not restarted or changed."
