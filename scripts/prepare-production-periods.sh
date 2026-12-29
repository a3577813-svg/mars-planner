#!/usr/bin/env bash
# Read-only checks on production, plus an independent release build against a
# previously migrated test DB. Does not stop, restart, merge, or migrate.
set -euo pipefail
umask 077
app=/opt/mars-planner
target="${1:-}"
testdb="${2:-}"
base=98342eb8b2af19ea4249b885db9316780991b522
tested=12f1bdaceb95ed88c725def8214e4e8cdc9a9ac1
die(){ echo "PREPARATION_STOPPED: $*" >&2; exit 1; }
[[ $EUID -eq 0 ]] || die "Run from root console"
[[ "$target" = "$tested" && "$testdb" =~ ^mars_planner_periods_test_[0-9]{8}_[0-9]{6}$ ]] || die "Use the pinned browser-tested revision and disposable test database"
cd "$app"
[[ "$(git rev-parse HEAD)" = "$base" && "$(git branch --show-current)" = main ]] || die "Unexpected production revision; inspect before proceeding"
git diff --quiet "$base" -- || die "Tracked production source has changes"
git diff --cached --quiet || die "Staged production changes"
git merge-base --is-ancestor "$base" "$target" || die "Release is not a fast-forward"
[[ -s .next/BUILD_ID && -s .env.local && -d node_modules && -d storage/submissions ]] || die "Missing working build or data"
nodebin="$(command -v node)"
command -v gs >/dev/null
command -v pm2 >/dev/null
# Do not display the PM2 environment or connection string.
pm2 jlist | env -i HOME=/root PATH=/usr/local/bin:/usr/bin:/bin "$nodebin" --env-file=.env.local -e '
  const fs=require("fs");
  const apps=JSON.parse(fs.readFileSync(0,"utf8")).filter(a=>a.name==="mars-planner");
  if(apps.length!==1||apps[0].pm2_env.status!=="online"||apps[0].pm2_env.pm_cwd!=="/opt/mars-planner")throw Error("Expected one online production service at /opt/mars-planner");
  const e=apps[0].pm2_env,vars=e.env||{};
  for(const key of ["MARS_INTERNAL_ORIGIN","MARS_PDF_ORIGIN","MARS_SUBMISSIONS_DIR","MARS_PDF_SECRET_FILE","MARS_ENABLE_PERIOD_TRANSITIONS"]){
   if(e[key]||vars[key]||process.env[key])throw Error("Unexpected production override: "+key);
  }
  for(const value of [e.DATABASE_URL,vars.DATABASE_URL]){
    if(value&&value!==process.env.DATABASE_URL)throw Error("PM2 DB configuration differs from .env.local");
  }
  console.log("PRODUCTION_PM2_OK");
' || die "Check process configuration"
mem="$(awk '/MemAvailable:/ {print $2}' /proc/meminfo)"
disk="$(df -Pk /opt | awk 'NR==2 {print $4}')"
store="$(du -sk storage | awk '{print $1}')"
# Space for release, independent full file backup, and temporary DB copy.
((mem>=2000000 && disk>=store+5000000)) || die "Insufficient free RAM or disk for safe release and backup"
echo "RESOURCES_OK: free_disk_KiB=$disk storage_KiB=$store available_RAM_KiB=$mem"
[[ "$(runuser -u postgres -- psql -X -At -v ON_ERROR_STOP=1 -d "$testdb" -c 'SELECT active_period_id FROM planner_period_state WHERE singleton;')" = "2026-2027-s2" ]] || die "Missing migrated test database"
env -i HOME=/root PATH=/usr/local/bin:/usr/bin:/bin "$nodebin" --env-file=.env.local - <<'NODE'
const fs=require("node:fs");
const {Pool}=require("pg");
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:1});
let client;
(async()=>{
 if(!process.env.DATABASE_URL)throw Error("Database URL missing");
 client=await pool.connect();
 await client.query("BEGIN READ ONLY");
 const {rows:[db]}=await client.query("SELECT current_database() AS name,current_user AS role,(SELECT rolsuper FROM pg_roles WHERE rolname=current_user) AS superuser,to_regclass('public.planner_period_state') IS NOT NULL AS migrated");
 if(db.name!=="mars_planner"||db.migrated||(!db.superuser&&db.role!=="mars_app"))throw Error("Unexpected production DB, migration state, or app role");
 console.log("PRODUCTION_DATABASE_OK: "+db.name+" role="+db.role);
 const {rows}=await client.query(`SELECT u.planner_type,s.status,s.pdf_path,
   (EXISTS (SELECT 1 FROM planner_entries p WHERE p.student_id=u.student_id AND p.planner_type=u.planner_type AND p.updated_at>s.submitted_at)
   OR EXISTS (SELECT 1 FROM planner_attachments a WHERE a.student_id=u.student_id AND a.planner_type=u.planner_type AND a.updated_at>s.submitted_at)) AS newer_answers
   FROM users u LEFT JOIN planner_submissions s ON s.student_id=u.student_id AND s.planner_type=u.planner_type WHERE u.is_active ORDER BY u.planner_type`);
 const totals={middle:0,senior:0};let submitted=0,files=0,stale=0;
 for(const row of rows){
   if(!(row.planner_type in totals))throw Error("Unknown level");
   totals[row.planner_type]++;
   if(row.status==="submitted"){
     submitted++;if(row.newer_answers)stale++;
     try{if(typeof row.pdf_path==="string"&&fs.statSync(row.pdf_path).size>5){
       const fd=fs.openSync(row.pdf_path,"r");
       try{const b=Buffer.alloc(5);if(fs.readSync(fd,b,0,5,0)===5&&b.toString()==="%PDF-")files++}finally{fs.closeSync(fd)}
     }}catch{}
   }
 }
 const {rows:[gen]}=await client.query("SELECT count(*)::int AS n FROM planner_submissions WHERE status='generating'");
 console.log("PRODUCTION_PLANNERS: "+JSON.stringify({active:rows.length,...totals,submitted,pdf_files:files,answers_newer_than_pdf:stale,generating:gen.n}));
 if(rows.length!==78||submitted!==rows.length||files!==rows.length||gen.n!==0)throw Error("Active roster/PDF count differs from the verified first-semester baseline or a PDF job is running");
 if(stale)console.log("ROLLOVER_WARNING: some PDFs predate later edits; review before switching semesters");
 await client.query("ROLLBACK");
})().catch(error=>{console.error("PRODUCTION_PREFLIGHT_FAILED:",error.code||error.message);process.exitCode=1})
 .finally(async()=>{if(client)client.release();await pool.end()});
NODE
echo "CHECKING NORMAL PRODUCTION CHROMIUM (blank PDF, no student data)..."
# The smoke test used a connected isolated browser; exercise the original
# standalone Chromium launch path from the deployment directory as well.
timeout 55s "$nodebin" - <<'NODE'
const pp=require("puppeteer-core");
(async()=>{
 const browser=await pp.launch({executablePath:"/usr/bin/chromium-browser",headless:true,timeout:35000,args:["--no-sandbox","--disable-setuid-sandbox","--disable-dev-shm-usage","--disable-background-networking","--disable-sync","--no-first-run"]});
 try{const page=await browser.newPage();await page.setContent("<h1>MARS blank release check</h1>");const data=Buffer.from(await page.pdf());if(data.subarray(0,5).toString()!=="%PDF-")throw Error("Invalid PDF");console.log("PRODUCTION_CHROMIUM_OK")}
 finally{await browser.close()}
})().catch(e=>{console.error("PRODUCTION_CHROMIUM_CHECK_FAILED:",String(e.message).split("\n")[0]);process.exitCode=1});
NODE
release="$(mktemp -d /opt/mars-period-release.XXXXXXXX)"
chmod 711 "$release"
trap 'chmod 700 "$release"' EXIT
build="$release/build"
mkdir "$build"
git archive "$target" | tar -xf - -C "$build"
cp -a --reflink=auto "$app/node_modules" "$build/node_modules"
[[ ! -e "$build/next.config.js" && ! -e "$build/next.config.mjs" ]] || die "Unexpected Next configuration"
printf '%s\n' 'module.exports = {experimental:{cpus:1,workerThreads:false}};' >"$build/next.config.js"
chown -R postgres:postgres "$build"
echo "PREPARING RELEASE AT: $release"
echo "BUILDING PRODUCTION-PORT VERSION AGAINST DISPOSABLE TEST DB..."
(
 cd "$build"
 runuser -u postgres -- env -i HOME=/var/lib/postgresql PATH=/usr/local/bin:/usr/bin:/bin PGHOST=/var/run/postgresql PGUSER=postgres PGDATABASE="$testdb" NEXT_TELEMETRY_DISABLED=1 NODE_OPTIONS=--max-old-space-size=1536 MARS_INTERNAL_ORIGIN=http://127.0.0.1:3000 nice -n 10 "$nodebin" node_modules/next/dist/bin/next build
) >"$release/build.log" 2>&1 || { tail -n 18 "$release/build.log"; die "Separate release build failed"; }
[[ -s "$build/.next/BUILD_ID" ]] || die "Build incomplete"
# Pin the release outside the build tree. No environment files are copied,
# and the main working tree / running process have not been touched.
printf '%s\n' "$target" >"$release/target"
printf '%s\n' "$base" >"$release/base"
printf '%s\n' "$testdb" >"$release/testdb"
sha256sum "$build/.next/BUILD_ID" >"$release/build-id.sha256"
chmod 700 "$release"
echo "PRODUCTION_RELEASE_PREPARED: $release"
echo "NO_PRODUCTION_CHANGES: database, code, PM2, and active semester unchanged"
