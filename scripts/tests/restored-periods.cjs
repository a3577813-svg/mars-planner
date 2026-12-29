// Runs only on an isolated restored PostgreSQL database. No web server,
// credentials, production writes, PDF generation or personal data in output.
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const ts=require("typescript");
const {Pool}=require("pg");
const dbName=process.env.PGDATABASE;
if(!/^mars_planner_periods_test_[0-9]{8}_[0-9]{6}$/.test(dbName||"")||
   process.env.PGHOST!=="/var/run/postgresql"||process.env.PGUSER!=="postgres"||
   process.env.DATABASE_URL)throw Error("Refusing to run outside the isolated test database");
require.extensions[".ts"]=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,"utf8"),{
 compilerOptions:{module:ts.ModuleKind.CommonJS,esModuleInterop:true}
}).outputText,f);
const pool=new Pool({host:"/var/run/postgresql",user:"postgres",database:dbName,max:2});
const tables=["planner_entries","planner_attachments","planner_submissions","tutor_comments","tutor_spread_reviews",
 "student_planner_access","spread_assignments","spread_text_overrides","calendar_events","staff_student_assignments"];
const accounts=["users","staff_users","admins","sessions","staff_sessions","admin_sessions"];
const old="2026-2027-s1",next="2026-2027-s2";
let actor=null,staff=null,admin=null;
function mock(file,exports){
 const id=path.resolve(__dirname,"../../app/lib",file+".ts");
 require.cache[id]={id,filename:id,loaded:true,exports};
}
mock("session",{getCurrentStudent:async()=>actor});
mock("staff-session",{getCurrentStaff:async()=>staff});
mock("admin-session",{getCurrentAdmin:async()=>admin});
let app;
async function scalar(q,p=[]){return (await pool.query(q,p)).rows[0].n}
async function fingerprint(t,period=null){
 assert.ok([...tables,...accounts].includes(t));
 const where=period?"WHERE period_id=$1":"";
 // Identical rows, including IDs, values, timestamps, photos, and
 // password hashes, without printing ANY of those values or hashes.
 const row=(await pool.query(
  "SELECT COUNT(*)::int AS n,md5(COALESCE(string_agg(h,'' ORDER BY h),'')) AS digest FROM (SELECT md5((to_jsonb(t)-'period_id')::text) AS h FROM "+t+" t "+where+") hashes",period?[period]:[]
 )).rows[0];
 return row;
}
const req=(period,kind,key,url,method="GET",body)=>new Request("http://localhost"+url,{
 method,headers:{"x-mars-period":period,"x-mars-actor":kind+":"+key,"Content-Type":"application/json"},
 ...(body?{body:JSON.stringify(body)}:{})
});
async function checkStatus(response,status,label){
 assert.equal(response.status,status,label);
 return status===200?response.json():null;
}
(async()=>{
 assert.equal(await scalar("SELECT current_database() AS n"),dbName);
 const before={};
 for(const t of [...tables,...accounts])before[t]=await fingerprint(t);
 const roster=(await pool.query("SELECT id,student_id,planner_type FROM users WHERE is_active ORDER BY id")).rows;
 assert.ok(roster.length>=2,"Need at least two active students for isolation checks");
 const submitted=await scalar("SELECT COUNT(*)::int AS n FROM users u JOIN planner_submissions s ON s.student_id=u.student_id AND s.planner_type=u.planner_type WHERE u.is_active AND s.status='submitted'");
 assert.equal(submitted,roster.length,"Some active students have not submitted");
 console.log("RESTORE_OK: active="+roster.length+", submitted="+submitted);
 const migration=fs.readFileSync(path.resolve(__dirname,"../004_planner_periods.sql"),"utf8");
 await pool.query(migration);
 assert.equal(await scalar("SELECT active_period_id AS n FROM planner_period_state"),old);
 for(const t of tables)assert.deepEqual(await fingerprint(t,old),before[t],"Migration changed rows in "+t);
 for(const t of accounts)assert.deepEqual(await fingerprint(t),before[t],"Migration changed account/session table "+t);
 console.log("MIGRATION_OK: "+tables.length+" period tables and "+accounts.length+" identity/session tables unchanged");
 app=require("../../app/lib/db.ts");
 const {periodJob}=require("../../app/lib/period-server.ts");
 const {rolloverPreview,rollover}=require("../../app/lib/period-rollover.ts");
 const preview=await periodJob(old,rolloverPreview);
 const ready=preview.students.filter(s=>s.ready).length;
 console.log("PDF_PATHS: "+ready+"/"+preview.students.length+" non-empty files");
 assert.equal(ready,preview.students.length,"Check original PDF paths/permissions before closing the test period");
 // Real service, separate test DB. Existing PDFs are only stat()'d, never written.
 assert.equal(await periodJob(old,()=>rollover(old,[]),true),next);
 assert.equal(await scalar("SELECT active_period_id AS n FROM planner_period_state"),next);
 for(const t of tables)assert.deepEqual(await fingerprint(t,old),before[t],"Rollover changed archive "+t);
 for(const t of accounts)assert.deepEqual(await fingerprint(t),before[t],"Rollover changed account/session table "+t);
 for(const t of tables.slice(0,5))assert.equal(await scalar("SELECT COUNT(*)::int AS n FROM "+t+" WHERE period_id=$1",[next]),0,"New period not empty: "+t);
 assert.equal(await scalar("SELECT COUNT(*)::int AS n FROM spread_assignments WHERE period_id=$1 AND NOT visible",[next]),83);
 assert.equal(await scalar("SELECT COUNT(*)::int AS n FROM spread_assignments WHERE period_id=$1 AND visible",[next]),0);
 assert.equal(await scalar("SELECT COUNT(*)::int AS n FROM student_planner_access WHERE period_id=$1 AND cardinality(allowed_pages)<>0",[next]),0);
 assert.equal(await scalar("SELECT COUNT(*)::int AS n FROM planner_period_students WHERE period_id=$1 AND is_active",[next]),roster.length);
 assert.equal(await scalar("SELECT COUNT(*)::int AS n FROM spread_text_overrides WHERE period_id=$1",[next]),before.spread_text_overrides.n);
 assert.equal(await scalar("SELECT COUNT(*)::int AS n FROM calendar_events WHERE period_id=$1",[next]),before.calendar_events.n);
 console.log("ROLLOVER_OK: first semester retained; second semester empty; 83 spreads closed");
 // Exercise actual route handlers with an injected authenticated actor (not
 // real credentials or a browser login). No requests leave this process.
 const planner=require("../../app/api/planner/route.ts");
 const archive=require("../../app/api/archive/route.ts");
 const attachment=require("../../app/api/planner/attachment/route.ts");
 actor=roster[0]; const first=actor, second=roster[1], key=()=>actor.id+":"+actor.planner_type;
 const field="mars-book-period-check-"+Date.now(),attachmentKey=field;
 let data=await checkStatus(await planner.GET(req(next,"student",key(),"/api/planner")),200,"Current GET");
 assert.equal(data.entries.length,0); assert.equal(data.attachments.length,0);
 await checkStatus(await planner.PUT(req(old,"student",key(),"/api/planner","PUT",{fieldKey:field,value:"stale"})),409,"Old submit rejected");
 await checkStatus(await planner.PUT(req(next,"student",key(),"/api/planner","PUT",{fieldKey:field,value:"TEST SECOND SEMESTER"})),200,"New save");
 await checkStatus(await attachment.PUT(req(next,"student",key(),"/api/planner/attachment","PUT",{attachmentKey,imageData:"data:image/png;base64,AAAA",caption:"TEST"})),200,"New attachment");
 data=await checkStatus(await planner.GET(req(next,"student",key(),"/api/planner")),200,"Read saved data");
 assert.equal(data.entries.length,1);assert.equal(data.entries[0].value,"TEST SECOND SEMESTER");
 assert.equal(data.attachments.length,1);
 actor=second;
 data=await checkStatus(await planner.GET(req(next,"student",key(),"/api/planner")),200,"Other student");
 assert.equal(data.entries.length,0);assert.equal(data.attachments.length,0);
 actor=first;
 const url="/api/archive?role=student&period="+old+"&student="+encodeURIComponent(second.student_id);
 data=await checkStatus(await archive.GET(req(next,"student",key(),url)),200,"Own archive");
 assert.equal(data.student.student_id,first.student_id,"Student can see another student's archive");
 assert.ok(!data.entries.some(x=>x.field_key===field),"New field leaked to archive");
 assert.ok(data.submissions.some(x=>x.hasPdf),"Original PDF unavailable");
 admin=(await pool.query("SELECT id,login FROM admins WHERE is_active LIMIT 1")).rows[0];
 assert.ok(admin,"No active admin for archive check");
 data=await checkStatus(await archive.GET(req(next,"admin",admin.id,"/api/archive?role=admin&period="+old)),200,"Admin archive roster");
 assert.equal(data.students.filter(s=>s.is_active).length,roster.length);
 const assignment=(await pool.query("SELECT a.staff_id,a.student_id,s.role,s.login FROM staff_student_assignments a JOIN staff_users s ON s.id=a.staff_id WHERE a.period_id=$1 AND s.is_active LIMIT 1",[old])).rows[0];
 assert.ok(assignment,"No staff assignment available");
 staff={id:assignment.staff_id,role:assignment.role,login:assignment.login};
 data=await checkStatus(await archive.GET(req(next,"staff",staff.id+":"+staff.role,"/api/archive?role=staff&period="+old+"&student="+encodeURIComponent(assignment.student_id))),200,"Tutor archive");
 assert.equal(data.student.student_id,assignment.student_id);
 const unassigned=(await pool.query("SELECT student_id FROM planner_period_students p WHERE period_id=$1 AND NOT EXISTS(SELECT 1 FROM staff_student_assignments a WHERE a.period_id=$1 AND a.staff_id=$2 AND a.student_id=p.student_id) LIMIT 1",[old,staff.id])).rows[0];
 if(unassigned)await checkStatus(await archive.GET(req(next,"staff",staff.id+":"+staff.role,"/api/archive?role=staff&period="+old+"&student="+encodeURIComponent(unassigned.student_id))),404,"Tutor cannot see unassigned archive");
 for(const t of tables)assert.deepEqual(await fingerprint(t,old),before[t],"Archive changed after new writes: "+t);
 console.log("API_CHECKS_OK: new entries/attachments, stale request rejection, archive roles, original rows identical");
 console.log("RESTORED_DATABASE_TEST_PASS");
})().catch(err=>{
 // Error detail from PostgreSQL could contain private row data. Do not print it.
 console.error("TEST_FAILED:",err.code||err.name||"Error",String(err.message||"").split("\n")[0]);
 process.exitCode=1;
}).finally(async()=>{if(app)await app.pool.end();await pool.end()});
