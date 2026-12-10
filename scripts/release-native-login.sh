#!/usr/bin/env bash
# One-time rollout of the native login form. Run from the deployed repository.
set -euo pipefail

root=$(pwd -P)
base=5d7b36f5b1b6a1dc587a99ba67181e793f1da49a
target=0a467fc6086f037ab9f0a3ec9630dade2d764bff
app=mars-planner
site=planner.nastianet.ru

die() { echo "STOP: $*" >&2; exit 1; }
[[ "$(git rev-parse --show-toplevel)" = "$root" ]] || die "Open the project directory"
exec 9< "$root"
flock -n 9 || die "A rollout is already running"
[[ "$(git rev-parse HEAD)" = "$base" ]] || die "Unexpected installed revision"
[[ "$(git rev-parse "$target^")" = "$base" ]] || die "Unexpected release"
check_sources() {
  git diff --quiet "$base" -- app/page.tsx app/components/RoleAccessControl.tsx || die "Login source has local changes"
  [[ ! -e app/lib/login-display.ts && ! -e app/api/auth/form ]] || die "New source path already exists"
}
check_sources
[[ -s .next/BUILD_ID && -x node_modules/.bin/tsc ]] || die "Build or dependencies missing"
pm2 describe "$app" >/dev/null

release=$(mktemp -d "$(dirname "$root")/mars-native-login.XXXXXXXX")
build="$release/build"
mkdir "$build"
tar -czf "$release/source-before.tar.gz" app/page.tsx app/components/RoleAccessControl.tsx
tar -tzf "$release/source-before.tar.gz" >/dev/null
echo "BACKUP $release/source-before.tar.gz"

tar --exclude=./.git --exclude=./.next --exclude=./node_modules --exclude=./storage --exclude='./.env*' -cf - . | tar -C "$build" -xf -
for env_file in "$root"/.env*; do
  [[ ! -f "$env_file" ]] || ln -s "$env_file" "$build/"
done
ln -s "$root/node_modules" "$build/node_modules"
git diff "$base" "$target" -- app > "$release/auth.patch"
(
  cd "$build"
  git apply --check "$release/auth.patch"
  git apply "$release/auth.patch"
  ./node_modules/.bin/tsc --noEmit --incremental false
  npm run build > "$release/build.log" 2>&1 || { tail -30 "$release/build.log"; exit 1; }
)
[[ -s "$build/.next/BUILD_ID" ]] || die "Build incomplete"
echo BUILD_OK
[[ "$(git rev-parse HEAD)" = "$base" ]] || die "Deployment changed during build"
check_sources
# Keep immutable assets reachable for pages opened before the restart.
tar -C .next/static -cf - . | tar -C "$build/.next/static" --skip-old-files -xf -

rollback() {
  local rc=$?
  trap - EXIT HUP INT TERM
  if [[ -d "$release/previous.next" ]]; then
    if [[ -e .next ]]; then mv .next "$release/failed.next"; fi
    mv "$release/previous.next" .next
    pm2 restart "$app"
    echo "ROLLBACK $base"
  fi
  exit "$rc"
}
trap rollback EXIT
trap 'exit 1' HUP INT TERM
mv .next "$release/previous.next"
mv "$build/.next" .next
pm2 restart "$app"

probe=(curl --noproxy '*' --resolve "$site:443:127.0.0.1" --max-time 4 -fsS)
ready=0
for attempt in {1..20}; do
  if "${probe[@]}" "https://$site/" -o "$release/home.html" 2>/dev/null && grep -Fq 'action="/api/auth/form"' "$release/home.html"; then
    ready=1
    break
  fi
  sleep 1
done
[[ "$ready" = 1 ]] || die "New login form did not appear"
# Missing fields exercise the native POST and origin check without accessing the database.
status=$("${probe[@]}" -H "Origin: https://$site" --data 'login=&password=' -D "$release/probe.headers" -o /dev/null -w '%{http_code}' "https://$site/api/auth/form")
[[ "$status" = 303 ]] && grep -Eiq '^location: (https?://[^/]+)?/\?error=missing[[:space:]]*$' "$release/probe.headers" || die "Unexpected form response"
"${probe[@]}" "https://$site/?error=missing" -o "$release/error.html"
grep -Fq 'Введите логин и пароль' "$release/error.html" || die "Missing server-rendered error"
git merge --ff-only "$target"
trap - EXIT HUP INT TERM
pm2 ls
echo "NATIVE_LOGIN_OK $(git rev-parse --short HEAD) HOME=200 FORM_POST=$status BACKUP=$release"
