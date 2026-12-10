#!/usr/bin/env bash
# Staged rollouts for the native form and its mobile styles. Run in the deployed repository.
set -euo pipefail

root=$(pwd -P)
app=mars-planner
site=planner.nastianet.ru

die() { echo "STOP: $*" >&2; exit 1; }
release_name=${1:-native-login}
case "$release_name" in
  native-login)
    base=5d7b36f5b1b6a1dc587a99ba67181e793f1da49a
    target=0a467fc6086f037ab9f0a3ec9630dade2d764bff
    parent="$base"
    sources=(app/page.tsx app/components/RoleAccessControl.tsx)
    additions=(app/lib/login-display.ts app/api/auth/form)
    success=NATIVE_LOGIN_OK
    ;;
  mobile-styles)
    base=0a467fc6086f037ab9f0a3ec9630dade2d764bff
    parent=986cc6d8738f14ff0db0c00be8e164c99b454b80
    target=98342eb8b2af19ea4249b885db9316780991b522
    sources=(app/page.tsx app/layout.tsx app/globals.css app/logo-fix.css app/student/page.tsx)
    additions=(app/components/LoginStyles.tsx app/student/layout.tsx)
    success=MOBILE_STYLES_OK
    ;;
  *) die "Unknown release" ;;
esac
[[ "$(git rev-parse --show-toplevel)" = "$root" ]] || die "Open the project directory"
exec 9< "$root"
flock -n 9 || die "A rollout is already running"
[[ "$(git rev-parse HEAD)" = "$base" ]] || die "Unexpected installed revision"
[[ "$(git rev-parse "$target^")" = "$parent" ]] || die "Unexpected release"
git merge-base --is-ancestor "$base" "$target" || die "Release is not a fast-forward"
check_sources() {
  git diff --quiet "$base" -- "${sources[@]}" || die "One of the release sources has local changes"
  local file
  for file in "${additions[@]}"; do
    [[ ! -e "$file" && ! -L "$file" ]] || die "New source path already exists: $file"
  done
}
check_sources
[[ -s .next/BUILD_ID && -x node_modules/.bin/tsc ]] || die "Build or dependencies missing"
pm2 describe "$app" >/dev/null

release=$(mktemp -d "$(dirname "$root")/mars-${release_name}.XXXXXXXX")
build="$release/build"
mkdir "$build"
tar -czf "$release/source-before.tar.gz" "${sources[@]}"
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
if [[ "$release_name" = mobile-styles ]]; then
  grep -Fq '<style id="mars-login-styles">' "$release/home.html" || die "Missing login styles in HTML"
  "${probe[@]}" "https://$site/student" -o "$release/student.html"
  node - "$release/student.html" <<'NODE' || die "Missing student cabinet styles in the HTML head"
const { readFileSync } = require("node:fs");
const head = readFileSync(process.argv[2], "utf8").split("</head>")[0];
const styles = head.match(/<style\b[^>]*>[\s\S]*?<\/style>/gi) || [];
if (!styles.some(style => style.includes(".brand img{width:80px}"))) process.exit(1);
NODE
fi
git merge --ff-only "$target"
trap - EXIT HUP INT TERM
pm2 ls
echo "$success $(git rev-parse --short HEAD) HOME=200 FORM_POST=$status BACKUP=$release"
