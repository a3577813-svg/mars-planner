/*
 * One-time first-semester administrator maintenance. Rebuild stale PDFs one
 * at a time. Never overwrite an existing PDF or mark a failed job submitted.
 * The old submission remains readable while the new file is generated.
 */
const fs=require("node:fs");
const path=require("node:path");
const crypto=require("node:crypto");
const {createRequire}=require("node:module");
const app="/opt/mars-planner";
const root=path.join(app,"storage/submissions");
const period="2026-2027-s1";
const req=createRequire(path.join(app,"package.json"));
const rosterSQL=`SELECT u.id AS user_id,u.student_id,u.planner_type,
 s.id AS submission_id,s.status,s.pdf_path,s.submitted_at::text AS submitted_at,s.updated_at::text AS updated_at,
 (EXISTS(SELECT 1 FROM planner_entries e WHERE e.period_id=$1 AND e.student_id=u.student_id AND e.planner_type=u.planner_type AND e.updated_at>s.submitted_at)
 OR EXISTS(SELECT 1 FROM planner_attachments a WHERE a.period_id=$1 AND a.student_id=u.student_id AND a.planner_type=u.planner_type AND a.updated_at>s.submitted_at)) AS stale
 FROM users u LEFT JOIN planner_submissions s ON s.student_id=u.student_id AND s.planner_type=u.planner_type AND s.period_id=$1
 WHERE u.is_active ORDER BY u.planner_type,u.student_id`;
const snapshotSQL=`SELECT clock_timestamp()::text AS captured,
 (SELECT md5(COALESCE(string_agg(h,'' ORDER BY h),'')) FROM (SELECT md5(to_jsonb(e)::text) h FROM planner_entries e WHERE e.period_id=$1 AND e.student_id=$2 AND e.planner_type=$3) x) AS entries,
 (SELECT md5(COALESCE(string_agg(h,'' ORDER BY h),'')) FROM (SELECT md5(to_jsonb(a)::text) h FROM planner_attachments a WHERE a.period_id=$1 AND a.student_id=$2 AND a.planner_type=$3) x) AS attachments,
 (SELECT md5(COALESCE(string_agg(h,'' ORDER BY h),'')) FROM (SELECT md5(to_jsonb(a)::text) h FROM student_planner_access a WHERE a.period_id=$1 AND a.student_id=$2) x) AS access,
 (SELECT md5(COALESCE(string_agg(h,'' ORDER BY h),'')) FROM (SELECT md5(to_jsonb(t)::text) h FROM spread_text_overrides t WHERE t.period_id=$1 AND t.audience=$3) x) AS template,
 (SELECT md5(COALESCE(string_agg(h,'' ORDER BY h),'')) FROM (SELECT md5(to_jsonb(t)::text) h FROM spread_assignments t WHERE t.period_id=$1 AND t.audience=$3) x) AS spreads`;
const updateSQL=`UPDATE planner_submissions s SET pdf_path=$1,submitted_at=$2::timestamptz,updated_at=clock_timestamp()
 WHERE s.id=$3 AND s.period_id=$4 AND s.student_id=$5 AND s.planner_type=$6
 AND s.status='submitted' AND s.pdf_path=$7 AND s.submitted_at=$8::timestamptz AND s.updated_at=$9::timestamptz
 AND EXISTS (SELECT 1 FROM users u WHERE u.id=$10 AND u.student_id=s.student_id AND u.planner_type=s.planner_type AND u.is_active)
 RETURNING s.id`;
function fileOK(f){
 try{
  if(typeof f!=="string"||!fs.realpathSync(f).startsWith(fs.realpathSync(root)+path.sep)||!fs.statSync(f).isFile())return false;
  const fd=fs.openSync(f,"r");try{const b=Buffer.alloc(5);return fs.readSync(fd,b,0,5,0)===5&&b.toString()==="%PDF-"}finally{fs.closeSync(fd)}
 }catch{return false}
}
function sameSnapshot(a,b){return ["entries","attachments","access","template","spreads"].every(k=>a[k]===b[k])}
async function main(){
 if(process.getuid()!==0||process.cwd()!==app||process.argv[2]!=="REFRESH_FIRST_SEMESTER"||!process.env.DATABASE_URL)throw Error("Expected root maintenance command");
 process.umask(0o077);
 const ts=req("typescript");
 require.extensions[".ts"]=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,"utf8"),{
  compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}
 }).outputText,f);
 const {db,pool}=req("./app/lib/db.ts");
 const {periodJob}=req("./app/lib/period-server.ts");
 const {generatePlannerPdf}=req("./app/lib/generate-planner-pdf.ts");
 const {PDFDocument}=req("pdf-lib");
 let browser,working;
 let refreshed=0,skipped=0,failed=0;
 const minted=new Set();
 const readRoster=async()=>await periodJob(period,async()=>(await db.query(rosterSQL,[period])).rows);
 const snapshot=async(row)=>(await db.query(snapshotSQL,[period,row.student_id,row.planner_type])).rows[0];
 try{
  const {rows:[info]}=await db.query("SELECT current_database() AS database,current_user AS role");
  if(info.database!=="mars_planner"||info.role!=="mars_app")throw Error("Unexpected production database or role");
  const roster=await readRoster();
  if(roster.length!==78||roster.some(r=>r.status!=="submitted"||!fileOK(r.pdf_path)))throw Error("Expected 78 active students with existing PDFs");
  const targets=roster.filter(r=>r.stale);
  console.log("PDF_REFRESH_PLAN:",JSON.stringify({active:roster.length,stale:targets.length,middle:targets.filter(r=>r.planner_type==="middle").length,senior:targets.filter(r=>r.planner_type==="senior").length}));
  if(!targets.length){console.log("PDF_REFRESH_PASS: no stale PDFs");return}
  // Work in a private, unique staging directory on the same filesystem.
  working=fs.mkdtempSync(path.join(root,".refresh-"));
  process.env.MARS_SUBMISSIONS_DIR=working;
  process.env.MARS_PDF_ORIGIN="https://planner.nastianet.ru";
  process.env.MARS_PDF_SECRET_FILE="/root/mars_pdf_access_secret";
  const destDir=path.join(root,period);
  fs.mkdirSync(destDir,{recursive:true});
  if(!fs.realpathSync(destDir).startsWith(fs.realpathSync(root)+path.sep))throw Error("Unexpected PDF directory");
  browser=await req("puppeteer-core").launch({executablePath:"/usr/bin/chromium-browser",headless:true,timeout:35000,args:["--no-sandbox","--disable-setuid-sandbox","--disable-dev-shm-usage","--disable-background-networking","--disable-sync","--no-first-run"]});
  for(let i=0;i<targets.length;i++){
   const initial=targets[i];
   let hash,newPath,lockCommitted=false;
   try{
    const row=(await readRoster()).find(r=>r.user_id===initial.user_id);
    if(!row||row.status!=="submitted"||!row.stale){skipped++;console.log("SKIPPED",i+1,"already changed or refreshed");continue}
    if(!fileOK(row.pdf_path)||!["middle","senior"].includes(row.planner_type))throw Error("Missing existing file or level");
    const start=await periodJob(period,()=>snapshot(row));
    // Short-lived session, used solely to render the existing student's work.
    // The password and all other sessions stay unchanged. Delete immediately.
    const token=crypto.randomBytes(32).toString("hex");
    hash=crypto.createHash("sha256").update(token).digest("hex");
    await db.query("INSERT INTO sessions(user_id,token_hash,expires_at) VALUES($1,$2,NOW()+INTERVAL '30 minutes')",[row.user_id,hash]);
    minted.add(hash);
    console.log("REFRESHING",i+1,"of",targets.length,row.planner_type);
    const pdf=await generatePlannerPdf({studentId:row.student_id,plannerType:row.planner_type,sessionToken:token,periodId:period,browser});
    if(!fileOK(pdf.finalPath)||!pdf.allowedPages.length)throw Error("Generated PDF missing");
    const doc=await PDFDocument.load(fs.readFileSync(pdf.finalPath));
    const pages=doc.getPageCount();
    if(pages<pdf.allowedPages.length)throw Error("Generated PDF has fewer pages than allowed spreads");
    // Unique new filename: no overwrite of legacy or previous period files.
    newPath=path.join(destDir,encodeURIComponent(row.student_id)+"-"+row.planner_type+"-refresh-"+crypto.randomUUID()+".pdf");
    fs.copyFileSync(pdf.finalPath,newPath,fs.constants.COPYFILE_EXCL);
    fs.chmodSync(newPath,0o600);
    // Compare the data again. An optimistic conditional update also rejects
    // concurrent resubmission. Use the snapshot timestamp, NOT finish time,
    // so any later answer remains detectable as stale even if written during
    // the final commit. Never change the existing status.
    const published=await periodJob(period,async()=>{
     const now=await snapshot(row);
     if(!sameSnapshot(start,now))return false;
     const update=await db.query(updateSQL,[newPath,start.captured,row.submission_id,period,row.student_id,row.planner_type,row.pdf_path,row.submitted_at,row.updated_at,row.user_id]);
     return update.rowCount===1;
    },true);
    if(!published){fs.rmSync(newPath,{force:true});newPath=undefined;skipped++;console.log("SKIPPED",i+1,"data changed during rendering; will need retry");continue}
    lockCommitted=true;refreshed++;console.log("REFRESHED",i+1,"pages="+pages,"spreads="+pdf.allowedPages.length);
   }catch(error){
    // If the commit outcome is uncertain, keep any new file. It is harmless
    // to retain an unused file; deleting a referenced file would be unsafe.
    failed++;console.error("REFRESH_FAILED",i+1,String(error.code||error.name||"Error"),String(error.message||"").split("\n")[0].slice(0,200));
    console.log("PREVIOUS_PDF_PRESERVED; stopping batch for diagnosis");
    break;
   }finally{
    if(hash){await db.query("DELETE FROM sessions WHERE token_hash=$1",[hash]);minted.delete(hash)}
    // All staged parts are disposable; published PDFs were copied separately.
    if(working)fs.rmSync(path.join(working,period),{recursive:true,force:true});
   }
  }
  const final=await readRoster();
  const stale=final.filter(r=>r.stale).length;
  const ready=final.filter(r=>r.status==="submitted"&&fileOK(r.pdf_path)).length;
  console.log("PDF_REFRESH_RESULT",JSON.stringify({refreshed,skipped,failed,ready,active:final.length,stale}));
  if(failed||stale||ready!==78||final.length!==78)process.exitCode=1;
  else console.log("PDF_REFRESH_PASS");
 }finally{
  if(browser)await browser.close().catch(()=>{});
  for(const hash of minted)await db.query("DELETE FROM sessions WHERE token_hash=$1",[hash]).catch(()=>{});
  if(working)fs.rmSync(working,{recursive:true,force:true});
  await pool.end();
 }
}
module.exports={rosterSQL,snapshotSQL,updateSQL,sameSnapshot};
if(require.main===module)main().catch(e=>{console.error("PDF_REFRESH_STOPPED:",String(e.code||e.message).slice(0,200));process.exitCode=1});
