#!/usr/bin/env bash
# Run as root; uses only the explicitly named disposable migrated database.
set -euo pipefail
umask 077
app=/opt/mars-planner
commit="${1:-}"
db="${2:-}"
reuse="${3:-}"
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
if [[ -n "$reuse" ]]; then
  if ((mem<1200000 || disk<1000000)); then echo "Not enough available RAM or disk for isolated browser test; stopped"; exit 1; fi
else
  if ((mem<2000000 || disk<5000000)); then echo "Not enough available RAM or disk for safe isolated build; stopped"; exit 1; fi
fi
active="$(runuser -u postgres -- psql -X -At -v ON_ERROR_STOP=1 -d "$db" -c 'SELECT active_period_id FROM planner_period_state WHERE singleton;')"
[[ "$active" = 2026-2027-s2 ]] || { echo "Expected restored test database in semester 2; stopped"; exit 1; }
if [[ -n "$reuse" ]]; then
  [[ "$reuse" =~ ^/var/tmp/mars-browser-check\.[A-Za-z0-9]+$ && -d "$reuse" && "$(realpath "$reuse")" = "$reuse" && "$(stat -c '%U' "$reuse")" = postgres ]] || { echo "Invalid existing isolated build directory"; exit 1; }
  work="$reuse"
  [[ -s "$work/.next/BUILD_ID" && -s "$work/pdf-secret" && -d "$work/submissions" && -d "$work/node_modules" ]] || { echo "Existing isolated build is incomplete"; exit 1; }
  # A newer smoke runner or launcher can reuse an identical completed
  # application build after verifying tracked runtime source hashes.
  while IFS= read -r -d '' item; do
    meta="${item%%$'\t'*}"
    file="${item#*$'\t'}"
    sha="${meta##* }"
    [[ -f "$work/$file" && "$(git -C "$app" hash-object --no-filters "$work/$file")" = "$sha" ]] || { echo "Existing isolated source mismatch: $file"; exit 1; }
  done < <(git -C "$app" ls-tree -rz "$commit" -- app public middleware.ts package.json package-lock.json)
  # Install only the pinned test runner (no runtime rebuild required).
  # Write as postgres, never as root in the postgres-owned source directory.
  git -C "$app" show "$commit:scripts/tests/browser-periods.cjs" | runuser -u postgres -- tee "$work/scripts/tests/browser-periods.cjs" >/dev/null
  echo "EXISTING_TEST_BUILD_VERIFIED"
else
work="$(mktemp -d /var/tmp/mars-browser-check.XXXXXXXX)"
chmod 700 "$work"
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
fi
echo "TEST DATABASE: $db"
echo "ISOLATED CODE AND PDF: $work"
cd "$work"
origin=http://127.0.0.1:3107
# Clean environment: no real .env.local, no production URL or production secret.
envargs=(HOME=/var/lib/postgresql PATH=/usr/local/bin:/usr/bin:/bin PGHOST=/var/run/postgresql PGUSER=postgres PGDATABASE="$db" NEXT_TELEMETRY_DISABLED=1 NODE_OPTIONS=--max-old-space-size=1536 MARS_INTERNAL_ORIGIN="$origin" MARS_PDF_ORIGIN="$origin" MARS_SUBMISSIONS_DIR="$work/submissions" MARS_PDF_SECRET_FILE="$work/pdf-secret" MARS_CHROMIUM_PATH="$chromium")
if [[ -z "$reuse" ]]; then
echo "BUILDING TEST VERSION (may take a few minutes)..."
if ! runuser -u postgres -- env -i "${envargs[@]}" nice -n 10 "$nodebin" node_modules/next/dist/bin/next build >"$work/build.log" 2>&1; then
  echo "TEST BUILD FAILED; last build lines (not a production error):"
  tail -n 18 "$work/build.log"
  exit 1
fi
fi
echo "TEST_BUILD_OK"
# Never start via PM2 or change the existing nginx configuration.
runuser -u postgres -- env -i "${envargs[@]}" nice -n 10 "$nodebin" node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3107 >"$work/server.log" 2>&1 &
server=$!
browser_pid=""
launch_dir=""
cleanup(){
  if [[ -n "$browser_pid" ]]; then kill "$browser_pid" 2>/dev/null || true; wait "$browser_pid" 2>/dev/null || true; fi
  if [[ -n "$launch_dir" ]]; then rm -f -- "$launch_dir/endpoint" "$launch_dir/endpoint.tmp"; fi
  kill "$server" 2>/dev/null || true; wait "$server" 2>/dev/null || true
}
trap cleanup EXIT
for i in $(seq 1 45); do
  if curl --noproxy '*' -fsS --max-time 2 "$origin/" >/dev/null 2>&1; then break; fi
  if ! kill -0 "$server" 2>/dev/null; then echo "TEST SERVER FAILED (see log in isolated directory)"; exit 1; fi
  sleep 1
done
curl --noproxy '*' -fsS --max-time 5 "$origin/" >/dev/null
echo "ISOLATED_SERVER_OK"
# Ubuntu Chromium is a Snap: the postgres system account is not permitted
# to launch it. Execute ONLY the pinned root-owned launcher and use the same
# loopback-only browser for the smoke test and its PDF. The database, app,
# and smoke test remain under postgres, and the launcher has no DB credentials.
launch_dir="$(mktemp -d /var/tmp/mars-browser-launch.XXXXXXXX)"
chmod 700 "$launch_dir"
git -C "$app" show "$commit:scripts/tests/launch-test-chromium.cjs" >"$launch_dir/launch.cjs"
(
  cd "$launch_dir"
  # Retain the root login session variables needed by Snap process tracking.
  # Do not pass database configuration or test/production PDF credentials.
  exec env -u DATABASE_URL -u PGHOST -u PGPORT -u PGUSER -u PGPASSWORD -u PGDATABASE -u PGOPTIONS -u MARS_PDF_SECRET_FILE -u MARS_PDF_ORIGIN -u MARS_INTERNAL_ORIGIN HOME=/root PATH=/usr/local/bin:/usr/bin:/bin nice -n 10 "$nodebin" "$launch_dir/launch.cjs" "$launch_dir/endpoint" "$chromium"
) >"$launch_dir/chromium.log" 2>&1 &
browser_pid=$!
for i in $(seq 1 50); do
  [[ -s "$launch_dir/endpoint" ]] && break
  kill -0 "$browser_pid" 2>/dev/null || break
  sleep 1
done
if [[ ! -s "$launch_dir/endpoint" ]]; then
  echo "ISOLATED_CHROMIUM_FAILED (not a production error):"
  head -n 8 "$launch_dir/chromium.log"; tail -n 20 "$launch_dir/chromium.log"
  exit 1
fi
echo "ISOLATED_CHROMIUM_OK"
endpoint="$(cat "$launch_dir/endpoint")"
[[ "$endpoint" =~ ^ws://127\.0\.0\.1:([0-9]+)/devtools/browser/[a-f0-9-]+$ ]] || { echo "Unexpected browser endpoint; stopped"; exit 1; }
debug_port="${BASH_REMATCH[1]}"
if ! ss -H -ltn "sport = :$debug_port" | awk -v port="$debug_port" 'NF>=4 { if ($4!="127.0.0.1:"port && $4!="[::1]:"port) bad=1; found=1 } END { exit (!found || bad) }'; then
  echo "Browser debugging socket is not exclusively loopback; stopped"
  exit 1
fi
runuser -u postgres -- env -i "${envargs[@]}" MARS_TEST_BROWSER_WS="$endpoint" nice -n 10 "$nodebin" scripts/tests/browser-periods.cjs
echo "TEST COMPLETE: original production service was not restarted or changed."
