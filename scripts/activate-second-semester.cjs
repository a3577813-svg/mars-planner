/*
 * One-time explicitly authorized transition. Use the already deployed rollout
 * service inside an exclusive transaction; verify every invariant before COMMIT.
 * The shell wrapper makes a fresh verified restore and stops only the app.
 */
const fs=require("node:fs");
const path=require("node:path");
const crypto=require("node:crypto");
const {createRequire}=require("node:module");
const app="/opt/mars-planner",storage=path.join(app,"storage/submissions");
const old="2026-2027-s1",next="2026-2027-s2";
const req=createRequire(path.join(app,"package.json"));
const contentTables=["planner_entries","planner_attachments","planner_submissions","tutor_comments","tutor_spread_reviews","student_planner_access","spread_assignments","spread_text_overrides","calendar_events","staff_student_assignments"];
const identityTables=["users","staff_users","admins","sessions","staff_sessions","admin_sessions"];
const periodTables=["planner_periods","planner_period_state","planner_period_students","planner_period_staff"];
const check=(condition,message)=>{if(!condition)throw Error(message)};
const digest=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
async function hash(file){
 const h=crypto.createHash("sha256"); for await(const chunk of fs.createReadStream(file))h.update(chunk);return h.digest("hex");
}
async function fingerprint(client,tables,where="",params=[]){
 const result=await client.query("SELECT jsonb_build_array("+tables.map(t=>`(SELECT jsonb_build_array(count(*),md5(COALESCE(string_agg(h,'' ORDER BY h),''))) FROM (SELECT md5(to_jsonb(x)::text) h FROM ${t} x ${where}) f)`).join(",")+")::text AS digest",params);
 return result.rows[0].digest;
}
async function fullFingerprint(client){return fingerprint(client,[...contentTables,...identityTables,...periodTables])}
async function archiveFingerprint(client){return fingerprint(client,contentTables,"WHERE period_id=$1",[old])}
const rosterSQL=`SELECT u.student_id,u.planner_type,s.status,s.pdf_path,s.submitted_at::text AS submitted_at,
 (EXISTS(SELECT 1 FROM planner_entries e WHERE e.period_id=$1 AND e.student_id=u.student_id AND e.planner_type=u.planner_type AND e.updated_at>s.submitted_at)
 OR EXISTS(SELECT 1 FROM planner_attachments a WHERE a.period_id=$1 AND a.student_id=u.student_id AND a.planner_type=u.planner_type AND a.updated_at>s.submitted_at)) AS stale
 FROM users u LEFT JOIN planner_submissions s ON s.student_id=u.student_id AND s.planner_type=u.planner_type AND s.period_id=$1
 WHERE u.is_active ORDER BY u.planner_type,u.student_id`;
async function validRoster(client,manifest,verifyFiles){
 const roster=(await client.query(rosterSQL,[old])).rows;
 check(roster.length===78&&roster.filter(r=>r.planner_type==="middle").length===37&&roster.filter(r=>r.planner_type==="senior").length===41,"Unexpected active roster");
 check(!roster.some(r=>r.status!=="submitted"||r.stale||!r.pdf_path),"All students must have current submitted PDF");
 check(Number((await client.query("SELECT count(*) FROM planner_submissions WHERE status='generating'")).rows[0].count)===0,"PDF generation in progress");
 check(manifest.period===old&&manifest.active_students===78&&manifest.pdfs.length===78,"Unexpected locally downloaded PDF manifest");
 const map=new Map(manifest.pdfs.map(r=>[r.student_id+"|"+r.planner_type,r]));
 check(map.size===78,"Manifest duplicate student");
 for(const r of roster){
  const m=map.get(r.student_id+"|"+r.planner_type);
  check(m&&m.original_path===r.pdf_path&&m.submitted_at===r.submitted_at,"A submission has changed since the downloaded archive; refresh/export again");
  const file=fs.realpathSync(r.pdf_path);
  check(file.startsWith(fs.realpathSync(storage)+path.sep)&&fs.statSync(file).isFile()&&fs.statSync(file).size>5,"Missing or invalid PDF path");
  if(verifyFiles)check(await hash(file)===m.sha256,"A PDF differs from the downloaded archive; export again");
 }
}
async function scalar(client,sql,params=[]){return Number((await client.query(sql,params)).rows[0].n)}
async function assertTransition(client,priorArchive,priorAccounts){
 const state=(await client.query("SELECT active_period_id FROM planner_period_state WHERE singleton")).rows[0];
 check(state?.active_period_id===next,"Wrong active period after rollover");
 check(await scalar(client,"SELECT count(*) AS n FROM planner_periods")===2,"Unexpected number of periods");
 check(await scalar(client,"SELECT count(*) AS n FROM planner_periods WHERE (id=$1 AND archived_at IS NOT NULL AND semester=1) OR (id=$2 AND archived_at IS NULL AND semester=2)",[old,next])===2,"Incorrect archival state");
 check(await archiveFingerprint(client)===priorArchive,"An original planner row changed");
 check(await fingerprint(client,identityTables)===priorAccounts,"An account or login session changed");
 for(const table of contentTables.slice(0,5))check(await scalar(client,"SELECT count(*) AS n FROM "+table+" WHERE period_id=$1",[next])===0,"New period contains old data: "+table);
 const groups=(await client.query("SELECT planner_type,count(*)::int AS n FROM planner_period_students WHERE period_id=$1 AND is_active GROUP BY planner_type ORDER BY planner_type",[next])).rows;
 check(digest(groups,[{planner_type:"middle",n:37},{planner_type:"senior",n:41}]),"New period active roster mismatch");
 check(await scalar(client,`SELECT count(*) AS n FROM users u FULL JOIN (SELECT * FROM planner_period_students WHERE period_id=$1) p ON p.student_id=u.student_id WHERE u.student_id IS NULL OR p.student_id IS NULL OR u.planner_type IS DISTINCT FROM p.planner_type OR u.display_name IS DISTINCT FROM p.display_name OR u.is_active IS DISTINCT FROM p.is_active`,[next])===0,"New period enrollment differs from account roster");
 check(await scalar(client,`SELECT count(*) AS n FROM planner_period_students p JOIN planner_period_students prior ON prior.student_id=p.student_id AND prior.period_id=$1 WHERE p.period_id=$2 AND p.grade IS DISTINCT FROM prior.grade`,[old,next])===0,"Grade changed between semesters");
 check(await scalar(client,`SELECT count(*) AS n FROM users u FULL JOIN (SELECT student_id,allowed_pages FROM student_planner_access WHERE period_id=$1) p ON p.student_id=u.student_id WHERE u.student_id IS NULL OR p.student_id IS NULL OR cardinality(p.allowed_pages) IS DISTINCT FROM 0`,[next])===0,"New individual access is not empty");
 const spreadGroups=(await client.query("SELECT audience,count(*)::int AS n,min(page_number)::int AS first,max(page_number)::int AS last,bool_and(visible IS FALSE AND week='' AND start_date IS NULL AND end_date IS NULL) AS closed FROM spread_assignments WHERE period_id=$1 GROUP BY audience ORDER BY audience",[next])).rows;
 check(digest(spreadGroups,[{audience:"middle",n:38,first:1,last:38,closed:true},{audience:"senior",n:45,first:1,last:45,closed:true}]),"All 83 spreads must begin closed");
 const staffDiff=await scalar(client,`WITH expected AS (SELECT a.staff_id,a.student_id FROM staff_student_assignments a JOIN users u ON u.student_id=a.student_id JOIN staff_users s ON s.id=a.staff_id WHERE a.period_id=$1 AND u.is_active AND s.is_active), actual AS (SELECT staff_id,student_id FROM staff_student_assignments WHERE period_id=$2) SELECT count(*) AS n FROM ((SELECT * FROM expected EXCEPT SELECT * FROM actual) UNION ALL (SELECT * FROM actual EXCEPT SELECT * FROM expected)) d`,[old,next]);
 check(staffDiff===0,"Active tutor assignments did not carry over");
 check(await scalar(client,`SELECT count(*) AS n FROM staff_users s FULL JOIN (SELECT staff_id,login,role FROM planner_period_staff WHERE period_id=$1) p ON p.staff_id=s.id WHERE s.id IS NULL OR p.staff_id IS NULL OR p.login IS DISTINCT FROM s.login OR p.role IS DISTINCT FROM s.role`,[next])===0,"Staff roster changed");
 for(const [table,cols] of [["spread_text_overrides","audience,page_number,selector,text_value"],["calendar_events","title,start_date,end_date,icon,sort_order,is_active"]]){
  const sql=`SELECT md5(COALESCE(string_agg(h,'' ORDER BY h),'')) AS digest FROM (SELECT md5(jsonb_build_array(${cols})::text) h FROM ${table} WHERE period_id=$1) x`;
  const a=(await client.query(sql,[old])).rows[0].digest,b=(await client.query(sql,[next])).rows[0].digest;
  check(a===b,"Inherited "+table+" differs");
 }
 // Prove the existing write guard protects archived data, without changing it.
 const sample=(await client.query("SELECT id FROM planner_entries WHERE period_id=$1 LIMIT 1",[old])).rows[0];
 check(sample,"No first-semester entries to test");
 await client.query("SAVEPOINT verify_archive_guard");
 let rejected=false;
 try{await client.query("UPDATE planner_entries SET value=value WHERE id=$1 AND period_id=$2",[sample.id,old])}catch(e){rejected=e.code==="55000"}
 await client.query("ROLLBACK TO SAVEPOINT verify_archive_guard");
 await client.query("RELEASE SAVEPOINT verify_archive_guard");
 check(rejected,"Archive write guard did not reject an attempted write");
 console.log("TRANSITION_INVARIANTS_OK: 78 archived planners, 78 new active students, 83 closed spreads, empty answers and reviews, same accounts and tutors");
}
async function main(){
 const [mode,expectedDb,archiveDir,fingerprintFile]=process.argv.slice(2);
 check(process.getuid()===0&&process.cwd()===app&&["CHECK","TEST","APPLY"].includes(mode)&&process.env.DATABASE_URL,"Invalid maintenance invocation");
 check(mode==="TEST"?/^mars_planner_s2verify_\d{8}_\d{6}$/.test(expectedDb):expectedDb==="mars_planner","Refusing unexpected database");
 check(archiveDir==="/root/MARS_2026-2027_semester1_FINAL_20261229_170758"&&fingerprintFile.startsWith("/root/mars-before-s2-"),"Unexpected archive or backup path");
 process.umask(0o077);
 if(mode==="TEST"){
  const url=new URL(process.env.DATABASE_URL);
  check(["postgres:","postgresql:"].includes(url.protocol)&&url.pathname==="/mars_planner","Unexpected database URL");
  url.pathname="/"+expectedDb;process.env.DATABASE_URL=url.toString();
 }
 const ts=req("typescript");
 require.extensions[".ts"]=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,"utf8"),{
  compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}
 }).outputText,f);
 const {pool,periodTransactions}=req("./app/lib/db.ts");
 const {rollover}=req("./app/lib/period-rollover.ts");
 const manifest=JSON.parse(fs.readFileSync(path.join(archiveDir,"PDF-manifest.json"),"utf8"));
 let client,transaction=false,tx;
 try{
  client=await pool.connect();
  const identity=(await client.query("SELECT current_database() AS database,current_user AS role")).rows[0];
  check(identity.database===expectedDb&&identity.role==="mars_app","Unexpected database or role");
  await client.query("SET TIME ZONE 'UTC'; SET DateStyle TO 'ISO, MDY'");
  await client.query("BEGIN");transaction=true;
  await client.query("SET LOCAL lock_timeout='15s'; SET LOCAL statement_timeout='90s'");
  const state=(await client.query("SELECT active_period_id FROM planner_period_state WHERE singleton FOR UPDATE")).rows[0];
  check(state?.active_period_id===old,"First semester is no longer active");
  check(await scalar(client,"SELECT count(*) AS n FROM planner_periods")===1,"Unexpected number of periods");
  await validRoster(client,manifest,mode==="CHECK");
  const before=await fullFingerprint(client);
  if(mode==="CHECK"){
   fs.writeFileSync(fingerprintFile,before+"\n",{flag:"wx",mode:0o600});
   await client.query("ROLLBACK");transaction=false;
   console.log("CURRENT_ARCHIVE_MATCHES: 78 original PDF hashes and submission references");
   return;
  }
  check(fs.readFileSync(fingerprintFile,"utf8").trim()===before,"Database differs from verified pre-transition snapshot");
  const priorArchive=await archiveFingerprint(client),priorAccounts=await fingerprint(client,identityTables);
  await client.query("SELECT set_config('mars.request_period',$1,true),set_config('mars.write_period',$1,true)",[old]);
  tx={client,periodId:old,afterCommit:[],closed:false};
  const activated=await periodTransactions.run(tx,()=>rollover(old,[]));
  check(activated===next,"Rollover returned wrong period");
  check(tx.afterCommit.length===0,"Unexpected asynchronous rollover work");
  await assertTransition(client,priorArchive,priorAccounts);
  await client.query("COMMIT");transaction=false;
  console.log(mode==="TEST"?"ISOLATED_ROLLOVER_PASS":"PRODUCTION_ROLLOVER_COMMITTED");
 }finally{
  if(transaction&&client)await client.query("ROLLBACK").catch(()=>{});
  if(tx)tx.closed=true;
  if(client)client.release();
  await pool.end();
 }
}
main().catch(e=>{console.error("ROLLOVER_STOPPED:",String(e.code||e.message).slice(0,240));process.exitCode=1});
