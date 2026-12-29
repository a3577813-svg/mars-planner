/* Export the current first-semester submissions and a consistent full DB dump.
 * Does not stop the service, change data, activate another period, or overwrite
 * earlier archives. Verify the dump by restoring it in a closed test database.
 */
const fs=require("node:fs");
const path=require("node:path");
const crypto=require("node:crypto");
const {createRequire}=require("node:module");
const {spawn,execFile}=require("node:child_process");
const {promisify}=require("node:util");
const exec=promisify(execFile);
const app="/opt/mars-planner",storage=path.join(app,"storage/submissions"),period="2026-2027-s1";
const req=createRequire(path.join(app,"package.json"));
const rosterSQL=`SELECT u.student_id,u.planner_type,s.status,s.pdf_path,s.submitted_at::text AS submitted_at,
 (EXISTS(SELECT 1 FROM planner_entries e WHERE e.period_id=$1 AND e.student_id=u.student_id AND e.planner_type=u.planner_type AND e.updated_at>s.submitted_at)
 OR EXISTS(SELECT 1 FROM planner_attachments a WHERE a.period_id=$1 AND a.student_id=u.student_id AND a.planner_type=u.planner_type AND a.updated_at>s.submitted_at)) AS stale
 FROM users u LEFT JOIN planner_submissions s ON s.student_id=u.student_id AND s.planner_type=u.planner_type AND s.period_id=$1
 WHERE u.is_active ORDER BY u.planner_type,u.student_id`;
const tables=["planner_entries","planner_attachments","planner_submissions","tutor_comments","tutor_spread_reviews","student_planner_access","spread_assignments","spread_text_overrides","calendar_events","staff_student_assignments","planner_periods","planner_period_state","planner_period_students","planner_period_staff","users","staff_users","admins"];
const fingerprintSQL="SELECT jsonb_build_array("+tables.map(t=>`(SELECT jsonb_build_array(count(*),md5(COALESCE(string_agg(h,'' ORDER BY h),''))) FROM (SELECT md5(to_jsonb(x)::text) h FROM ${t} x) f)`).join(",")+")::text AS digest";
async function hash(file){
 const h=crypto.createHash("sha256");for await(const chunk of fs.createReadStream(file))h.update(chunk);return h.digest("hex");
}
function checkPDF(file){
 const actual=fs.realpathSync(file);
 if(!actual.startsWith(fs.realpathSync(storage)+path.sep)||!fs.statSync(actual).isFile())throw Error("PDF path outside submissions");
 const fd=fs.openSync(actual,"r");try{const b=Buffer.alloc(5);if(fs.readSync(fd,b,0,5,0)!==5||b.toString()!=="%PDF-")throw Error("Invalid PDF")}finally{fs.closeSync(fd)}
 return actual;
}
const command=async(executable,args,options={})=>exec(executable,args,{maxBuffer:4*1024*1024,...options});
function runToFile(executable,args,file){
 return new Promise((resolve,reject)=>{
  const fd=fs.openSync(file,"wx",0o600);
  const p=spawn(executable,args,{stdio:["ignore",fd,"inherit"]});fs.closeSync(fd);
  p.on("error",reject);p.on("exit",(code,signal)=>code===0?resolve():reject(Error(executable+" failed: "+(signal||code))));
 });
}
function runFromFile(executable,args,file){
 return new Promise((resolve,reject)=>{
  const fd=fs.openSync(file,"r");
  const p=spawn(executable,args,{stdio:[fd,"ignore","inherit"]});fs.closeSync(fd);
  p.on("error",reject);p.on("exit",(code,signal)=>code===0?resolve():reject(Error(executable+" failed: "+(signal||code))));
 });
}
async function main(){
 if(process.getuid()!==0||process.cwd()!==app||process.argv[2]!=="EXPORT_FIRST_SEMESTER"||!process.env.DATABASE_URL)throw Error("Expected root export command");
 process.umask(0o077);
 const {Pool}=req("pg"),pool=new Pool({connectionString:process.env.DATABASE_URL,max:1});
 let client,transaction=false,out,stage,verifydb;
 const stamp=new Date().toISOString().replaceAll("-","").replaceAll(":","").replace("T","_").slice(0,15);
 const base="/root/MARS_2026-2027_semester1_FINAL_"+stamp;
 try{
  client=await pool.connect();
  const {rows:[db]}=await client.query("SELECT current_database() AS database,current_user AS role");
  if(db.database!=="mars_planner"||db.role!=="mars_app")throw Error("Unexpected production database or role");
  await client.query("SET TIME ZONE 'UTC'; SET DateStyle TO 'ISO, MDY'");
  await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");transaction=true;
  const {rows:[state]}=await client.query("SELECT active_period_id FROM planner_period_state WHERE singleton");
  if(state.active_period_id!==period)throw Error("First semester is not active");
  const {rows:roster}=await client.query(rosterSQL,[period]);
  if(roster.length!==78||roster.some(r=>r.status!=="submitted"||r.stale||!r.pdf_path))throw Error("Expected 78 current PDFs and zero stale submissions");
  const total=roster.reduce((s,r)=>s+fs.statSync(checkPDF(r.pdf_path)).size,0);
  const space=fs.statfsSync("/root");
  if(space.bavail*space.bsize<total*2.5+512*1024*1024)throw Error("Insufficient disk space");
  const fingerprint=(await client.query(fingerprintSQL)).rows[0].digest;
  const {rows:[snap]}=await client.query("SELECT pg_export_snapshot() AS snapshot");
  fs.mkdirSync(base,{mode:0o700});out=base;
  stage=path.join(out,"pdf-stage");fs.mkdirSync(stage,{mode:0o700});
  console.log("EXPORTING",roster.length,"current PDFs from one database snapshot");
  const manifest=[];
  for(const row of roster){
   if(!/^ID\d+$/i.test(row.student_id)||!["middle","senior"].includes(row.planner_type))throw Error("Unexpected student identifier or planner type");
   const filename=row.student_id+"-"+row.planner_type+"-final.pdf";
   const src=checkPDF(row.pdf_path),dest=path.join(stage,filename);
   fs.copyFileSync(src,dest,fs.constants.COPYFILE_EXCL);
   const sha=await hash(dest);
   if(sha!==await hash(src))throw Error("PDF changed while copying; retry");
   manifest.push({student_id:row.student_id,planner_type:row.planner_type,submitted_at:row.submitted_at,archive_filename:filename,original_path:row.pdf_path,sha256:sha});
  }
  console.log("PDF_SNAPSHOT_OK",manifest.length);
  const dump=path.join(out,"mars_planner_semester1_final.dump");
  await runToFile("runuser",["-u","postgres","--","pg_dump","-Fc","-d","mars_planner","--snapshot="+snap.snapshot],dump);
  await client.query("COMMIT");transaction=false;
  console.log("DATABASE_SNAPSHOT_OK");
  // Restore as postgres in a new DB with PUBLIC connection revoked. Never
  // restore into production; the temporary DB is removed after verification.
  verifydb="mars_planner_finalcheck_"+stamp;
  await command("runuser",["-u","postgres","--","createdb","--template=template0",verifydb]);
  await command("runuser",["-u","postgres","--","psql","-X","-v","ON_ERROR_STOP=1","-d","postgres","-c",'REVOKE CONNECT ON DATABASE "'+verifydb+'" FROM PUBLIC;']);
  await runFromFile("runuser",["-u","postgres","--","pg_restore","--single-transaction","--exit-on-error","-d",verifydb],dump);
  const check=await command("runuser",["-u","postgres","--","psql","-X","-qAt","-v","ON_ERROR_STOP=1","-d",verifydb,"-c","SET TIME ZONE 'UTC'; SET DateStyle TO 'ISO, MDY'; "+fingerprintSQL]);
  if(check.stdout.trim()!==fingerprint)throw Error("Restored database fingerprint mismatch");
  console.log("DATABASE_RESTORE_VERIFIED");
  await command("runuser",["-u","postgres","--","dropdb",verifydb]);verifydb=undefined;
  const archive=path.join(out,"MARS_2026-2027_semester1_PDF_FINAL.tar.gz");
  const files=manifest.map(r=>r.archive_filename);
  await command("nice",["-n","10","tar","-czf",archive,"-C",stage,"--",...files]);
  const list=await command("tar",["-tzf",archive]);
  if(JSON.stringify(list.stdout.trim().split("\n").sort())!==JSON.stringify([...files].sort()))throw Error("Wrong final PDF archive contents");
  await command("gzip",["-t",archive]);
  // Reject a supposedly final export if data or the PDFs changed during
  // preparation; no production writes are made by this verification.
  for(const row of manifest)if(await hash(checkPDF(row.original_path))!==row.sha256)throw Error("A live PDF changed during the export; do not activate next period");
  const after=(await client.query(fingerprintSQL)).rows[0].digest;
  if(after!==fingerprint)throw Error("Planner data changed during export; repeat after editing stops");
  const manifestPath=path.join(out,"PDF-manifest.json");
  fs.writeFileSync(manifestPath,JSON.stringify({period,active_students:manifest.length,pdfs:manifest},null,2)+"\n");
  fs.writeFileSync(path.join(out,"SHA256SUMS"),(await Promise.all([archive,dump,manifestPath].map(async f=>(await hash(f))+"  "+path.basename(f)))).join("\n")+"\n");
  if((await client.query(fingerprintSQL)).rows[0].digest!==fingerprint)throw Error("Planner data changed while finishing export; repeat before rollover");
  console.log("ARCHIVE_VERIFIED",manifest.length);
  console.log("FINAL_EXPORT_DIR:",out);
  console.log("FINAL_SEMESTER_ONE_EXPORT_PASS");
 }catch(e){if(out)console.log("INCOMPLETE_EXPORT_DIRECTORY (do not use for rollover):",out);throw e}
 finally{
  if(transaction&&client)await client.query("ROLLBACK").catch(()=>{});
  if(client)client.release();
  await pool.end();
  if(stage)fs.rmSync(stage,{recursive:true,force:true});
  if(verifydb)console.log("ISOLATED_RESTORE_RETAINED_FOR_DIAGNOSIS:",verifydb);
 }
}
module.exports={rosterSQL,fingerprintSQL};
if(require.main===module)main().catch(e=>{console.error("FINAL_EXPORT_STOPPED:",String(e.code||e.message).slice(0,200));process.exitCode=1});
