#!/usr/bin/env bash
# Run as root on the server, only against a fresh isolated database.
# Argument is the pinned Git commit to test; no working-tree checkout.
set -euo pipefail
umask 077
app=/opt/mars-planner
backup=/var/lib/postgresql/mars_planner_semester1_final_20261229.dump
commit="${1:-}"
[[ $EUID -eq 0 ]] || { echo "Run from root console"; exit 1; }
[[ "$commit" =~ ^[0-9a-f]{40}$ ]] || { echo "Missing pinned test commit"; exit 1; }
git -C "$app" cat-file -e "$commit^{commit}"
test -s "$backup"
test -d "$app/node_modules"
nodebin="$(command -v node)"
name="mars_planner_periods_test_$(date -u +%Y%m%d_%H%M%S)"
work="$(mktemp -d /var/tmp/mars-period-check.XXXXXXXX)"
chmod 700 "$work"
echo "TEST DATABASE: $name"
echo "ISOLATED CODE: $work"
git -C "$app" archive "$commit" app/lib app/api scripts/004_planner_periods.sql scripts/tests/restored-periods.cjs | tar -xf - -C "$work"
# Reserve a unique database; never restore over a pre-existing database.
runuser -u postgres -- createdb --template=template0 "$name"
runuser -u postgres -- psql -X -v ON_ERROR_STOP=1 -d postgres -c "REVOKE CONNECT ON DATABASE \"$name\" FROM PUBLIC;"
runuser -u postgres -- pg_restore --single-transaction --no-owner --no-acl -d "$name" "$backup"
# Execute only the isolated code; no real .env.local is loaded. PostgreSQL
# receives the database name explicitly and the script checks it again.
chown -R postgres:postgres "$work"
cd "$work"
runuser -u postgres -- env -i HOME=/var/lib/postgresql PATH=/usr/bin:/bin PGHOST=/var/run/postgresql PGUSER=postgres PGDATABASE="$name" NODE_PATH="$app/node_modules" "$nodebin" scripts/tests/restored-periods.cjs
echo "TEST ONLY: $name"
echo "No production deploy or change to the original database."
