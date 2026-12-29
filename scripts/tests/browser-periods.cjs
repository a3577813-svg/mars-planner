// Browser smoke test on an already migrated disposable restored database.
// It NEVER starts or contacts the live web application.
const assert=require("node:assert/strict");
const crypto=require("node:crypto");
const fs=require("node:fs");
const path=require("node:path");
const bcrypt=require("bcryptjs");
const {Pool}=require("pg");
const puppeteer=require("puppeteer-core");
const {PDFDocument}=require("pdf-lib");
const name=process.env.PGDATABASE,origin=process.env.MARS_PDF_ORIGIN;
const browserEndpoint=process.env.MARS_TEST_BROWSER_WS;
if(!/^mars_planner_periods_test_[0-9]{8}_[0-9]{6}$/.test(name||"")||
 process.env.PGHOST!=="/var/run/postgresql"||process.env.PGUSER!=="postgres"||process.env.DATABASE_URL||
 !/^ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[a-f0-9-]+$/.test(browserEndpoint||"")||
 origin!=="http://127.0.0.1:3107"||!process.env.MARS_SUBMISSIONS_DIR?.startsWith("/var/tmp/mars-browser-check."))
 throw Error("Refusing to run outside an isolated test environment");
const pool=new Pool({host:"/var/run/postgresql",user:"postgres",database:name,max:2});
const old="2026-2027-s1",next="2026-2027-s2";
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let browser,step="preflight",lastPage;
function mark(label){step=label;console.log("CHECK: "+label)}
async function query(q,p=[]){return (await pool.query(q,p)).rows}
async function waitDb(fn,label,ms=12000){
 const until=Date.now()+ms;while(Date.now()<until){if(await fn())return;await sleep(250)}
 throw Error(label);
}
const password=crypto.randomBytes(24).toString("base64url");
async function login(account,expected,mobile=true){
 const context=await browser.createBrowserContext();
 const page=await context.newPage();
 lastPage=page;
 page.on("response",r=>{const u=new URL(r.url());if(u.origin===origin&&u.pathname.startsWith("/api/")&&r.status()>=400)console.log("HTTP "+r.status()+" "+r.request().method()+" "+u.pathname)});
 page.on("pageerror",e=>console.log("BROWSER_PAGE_ERROR: "+(e.name||"Error")));
 page.on("dialog",d=>{console.log("BROWSER_DIALOG: "+d.type());void d.dismiss().catch(()=>{})});
 page.setDefaultTimeout(25000);
 await page.setViewport(mobile?{width:390,height:844,isMobile:true,hasTouch:true}:{width:1366,height:900});
 await page.setRequestInterception(true);
 page.on("request",r=>{
  const u=r.url();
  if(u.startsWith(origin+"/")||u.startsWith("data:")||u.startsWith("blob:"))void r.continue().catch(()=>{});
  else void r.abort().catch(()=>{});
 });
 const label=step;
 mark(label+" / login form");
 await page.goto(origin+"/",{waitUntil:"domcontentloaded"});
 await page.type("input[name=login]",account);
 await page.type("input[name=password]",password);
 mark(label+" / submit login");
 await Promise.all([page.waitForNavigation({waitUntil:"domcontentloaded"}),page.click("button[type=submit]")]);
 assert.equal(new URL(page.url()).pathname,expected,"Native login did not reach expected cabinet");
 mark(label+" / authenticated cabinet");
 await page.waitForFunction(()=>!!localStorage.getItem("mars-active-account"));
 console.log("LOGIN_OK: "+expected);
 return {page,context};
}
async function goto(page,route){
 await page.goto(origin+route,{waitUntil:"domcontentloaded"});
}
async function archive(page,role,student){
 mark(role+" archive / period list");
 await goto(page,"/archive?role="+role);
 await page.waitForFunction(()=>Array.from(document.querySelectorAll("select option")).some(x=>x.value==="2026-2027-s1"));
 // Do not dispatch a synthetic change for an already selected option. In
 // particular, reselecting the same student clears the existing detail
 // without changing the state value, so React would not fetch it again.
 if(await page.$eval("select",el=>el.value)!==old)await page.select("select",old);
 if(student){
  mark(role+" archive / student list");
  await page.waitForFunction(s=>Array.from(document.querySelectorAll("select")[1]?.options||[]).some(x=>x.value===s),{},student);
  const selects=await page.$$("select");
  if(await selects[1].evaluate(el=>el.value)!==student)await selects[1].select(student);
 }
 mark(role+" archive / selected PDF");
 await page.waitForFunction((p,r,s)=>Array.from(document.querySelectorAll("a.pdf")).some(x=>{
  const q=new URL(x.href).searchParams;
  return x.textContent.includes("PDF")&&q.get("period")===p&&q.get("role")===r&&(!s||q.get("student")===s);
 }),{},old,role,student||"");
 mark(role+" archive / download PDF");
 const status=await page.evaluate(async()=>{const r=await fetch(document.querySelector("a.pdf").href);const reader=r.body?.getReader();const first=await reader?.read();await reader?.cancel();return {status:r.status,pdf:r.headers.get("content-type")?.includes("application/pdf"),first:first?.value?.length||0}});
 assert.ok(status.status===200&&status.pdf&&status.first>0,"Archive PDF is not downloadable");
}
async function saveSpread(page,audience){
 mark("admin "+audience+" / spread settings");
 await goto(page,"/admin/spreads");
 if(audience==="senior"){
  await page.waitForFunction(()=>Array.from(document.querySelectorAll(".toolbar button")).some(b=>b.textContent.includes("8–11")));
  await page.evaluate(()=>Array.from(document.querySelectorAll(".toolbar button")).find(b=>b.textContent.includes("8–11")).click());
 }
 await page.waitForFunction((level,count)=>document.querySelector(".toolbar button.active")?.textContent.includes(level)&&document.querySelectorAll(".list article").length===count&&document.querySelector(".hero button")?.disabled===false&&!!document.querySelector(".list article input[type=checkbox]"),{},audience==="senior"?"8–11":"5–7",audience==="senior"?45:38);
 mark("admin "+audience+" / toggle first spread");
 const closed=await page.$eval(".list article input[type=checkbox]",el=>!el.checked);
 if(closed)await page.click(".list article .toggle span");
 await page.waitForFunction(()=>document.querySelector(".list article input[type=checkbox]")?.checked===true);
 mark("admin "+audience+" / save first spread");
 const [response]=await Promise.all([
  page.waitForResponse(r=>new URL(r.url()).pathname==="/api/spread-assignments"&&r.request().method()==="PUT"),
  page.click(".hero button")
 ]);
 assert.equal(response.status(),200,"Spread settings API did not accept save");
 const result=await query("SELECT visible FROM spread_assignments WHERE period_id=$1 AND audience=$2 AND page_number=1",[next,audience]);
 assert.equal(result[0].visible,true,"Admin did not open spread");
 console.log("BROWSER_OK: admin opened "+audience+" first spread");
}
async function answer(page,account,senior){
 const label=senior?"senior":"middle";
 mark(label+" / open spread");
 const route="/book?page=1&mode=student"+(senior?"&senior=1":"");
 await goto(page,route);
 assert.equal(new URL(page.url()).pathname,"/book","Opened spread is inaccessible");
 mark(label+" / load field values");
 await page.waitForFunction(()=>document.documentElement.dataset.marsPlannerReady==="1");
 const field="mars-"+(senior?"senior-shared":"book")+"-p1-project-a";
 const marker="BROWSER CHECK "+(senior?"SENIOR":"MIDDLE")+" "+crypto.randomBytes(4).toString("hex");
 mark(label+" / enter and save answer");
 await page.waitForSelector(".page textarea");
 await page.click(".page textarea");
 // Select the text without changing its value, then type via real browser
 // keyboard events. Puppeteer press() accepts a single key, not Control+a.
 await page.$eval(".page textarea",el=>{el.focus();el.select()});
 await page.keyboard.type(marker,{delay:5});
 await page.waitForFunction(v=>document.querySelector(".page textarea")?.value===v,{},marker);
 await waitDb(async()=> (await query("SELECT value FROM planner_entries WHERE period_id=$1 AND student_id=$2 AND field_key=$3",[next,account.student_id,field]))[0]?.value===marker,"Text entered in browser was not saved");
 mark(label+" / reload saved answer");
 await page.reload({waitUntil:"domcontentloaded"});
 await page.waitForFunction(v=>document.querySelector(".page textarea")?.value===v,{},marker);
 return marker;
}
async function digest(){
 const result=await query("SELECT count(*)::int AS n,md5(COALESCE(string_agg(h,'' ORDER BY h),'')) AS digest FROM (SELECT md5(to_jsonb(t)::text) AS h FROM planner_entries t WHERE period_id=$1) a",[old]);
 return result[0];
}
(async()=>{
 assert.equal((await query("SELECT current_database() AS name"))[0].name,name);
 assert.equal((await query("SELECT active_period_id FROM planner_period_state"))[0].active_period_id,next);
 assert.ok((await query("SELECT count(*)::int AS n FROM planner_period_students WHERE period_id=$1 AND is_active",[old]))[0].n>=78);
 const prior=await digest();
 browser=await puppeteer.connect({browserWSEndpoint:browserEndpoint});
 console.log("BROWSER_CONNECTED: isolated Chromium");
 // These random credentials exist ONLY on the restored copy. No actual
 // student passwords are read, transmitted or printed.
 const middle=(await query("SELECT id,student_id FROM users WHERE is_active AND planner_type='middle' ORDER BY id LIMIT 1"))[0];
 const senior=(await query("SELECT id,student_id FROM users WHERE is_active AND planner_type='senior' ORDER BY id LIMIT 1"))[0];
 const staff=(await query("SELECT s.id,s.login,a.student_id FROM staff_users s JOIN staff_student_assignments a ON a.staff_id=s.id AND a.period_id=$1 WHERE s.is_active AND s.role='teacher' ORDER BY s.id LIMIT 1",[old]))[0];
 const methodist=(await query("SELECT s.id,s.login,a.student_id FROM staff_users s JOIN staff_student_assignments a ON a.staff_id=s.id AND a.period_id=$1 WHERE s.is_active AND s.role='methodist' ORDER BY s.id LIMIT 1",[old]))[0];
 const admin=(await query("SELECT id,login FROM admins WHERE is_active AND login='admin' LIMIT 1"))[0];
 assert.ok(middle&&senior&&staff&&admin,"Missing test identities");
 const hash=await bcrypt.hash(password,10);
 await pool.query("UPDATE users SET password_hash=$1 WHERE id IN ($2,$3)",[hash,middle.id,senior.id]);
 await pool.query("UPDATE admins SET password_hash=$1 WHERE id=$2",[hash,admin.id]);
 await pool.query("UPDATE staff_users SET password_hash=$1 WHERE id=$2 OR id=$3",[hash,staff.id,methodist?.id??staff.id]);
 step="middle student mobile login";
 let m=await login(middle.student_id,"/student");
 await m.page.waitForFunction(()=>document.body.textContent.includes("II полугодие"));
 await archive(m.page,"student");
 await m.context.close();
 console.log("BROWSER_OK: middle mobile login and original PDF archive");
 step="senior mobile login";
 let s=await login(senior.student_id,"/senior/cabinet-preview");
 await s.page.waitForFunction(()=>document.body.textContent.includes("II полугодие"));
 await archive(s.page,"student");
 await s.context.close();
 console.log("BROWSER_OK: senior mobile login and original PDF archive");
 step="admin desktop";
 const a=await login(admin.login,"/admin",false);
 mark("admin / academic periods settings");
 await goto(a.page,"/admin/periods");
 await a.page.waitForFunction(()=>document.body.textContent.includes("Переключение заблокировано"));
 console.log("BROWSER_OK: administrative period transition locked");
 await archive(a.page,"admin",middle.student_id);
 await saveSpread(a.page,"middle");await saveSpread(a.page,"senior");
 await a.context.close();
 console.log("BROWSER_OK: administrator, archive and opening both levels");
 step="middle answer";
 m=await login(middle.student_id,"/student");await answer(m.page,middle,false);await m.context.close();
 step="senior answer";
 s=await login(senior.student_id,"/senior/cabinet-preview");await answer(s.page,senior,true);await s.context.close();
 console.log("BROWSER_OK: both levels save and reload field values");
 step="teacher archive";
 const t=await login(staff.login,"/teacher",false);
 await archive(t.page,"staff",staff.student_id);await t.context.close();
 console.log("BROWSER_OK: teacher archive");
 if(methodist){step="methodist archive";const e=await login(methodist.login,"/methodist",false);await archive(e.page,"staff",methodist.student_id);await e.context.close();console.log("BROWSER_OK: methodist archive")}
 else console.log("BROWSER_SKIP: methodist has no historic assignment");
 // Invoke the actual PDF generation function directly for one open spread,
 // using this instance only, not the aggregate rebuild from the live system.
 step="new PDF";
 const ts=require("typescript");
 require.extensions[".ts"]=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f);
 const {generatePlannerPdf}=require("../../app/lib/generate-planner-pdf.ts");
 const {pool:appPool}=require("../../app/lib/db.ts");
 try{
  const result=await generatePlannerPdf({studentId:middle.student_id,plannerType:"middle",password,periodId:next,browser});
  assert.ok(result.finalPath.startsWith(path.join(process.env.MARS_SUBMISSIONS_DIR,next)+"/"));
  const doc=await PDFDocument.load(fs.readFileSync(result.finalPath));
  assert.ok(doc.getPageCount()>0);
 }finally{await appPool.end()}
 assert.deepEqual(await digest(),prior,"Archived answers changed");
 console.log("BROWSER_OK: generated a second-semester PDF in isolated storage");
 console.log("BROWSER_SMOKE_PASS");
})().catch(async err=>{
 console.error("BROWSER_SMOKE_FAILED at "+step+": "+err.name+" "+String(err.message||"").split("\n")[0]);
 // Report safe structural diagnostics only, never student names, answers,
 // authentication tokens, passwords or screenshots of private records.
 if(lastPage&&!lastPage.isClosed()){
  try{
   console.error("BROWSER_DIAGNOSTICS",JSON.stringify(await lastPage.evaluate(()=>({
    path:location.pathname,hasAlert:!!document.querySelector('[role="alert"]'),
    selects:Array.from(document.querySelectorAll("select")).map(el=>el.options.length),
    pdfLinks:document.querySelectorAll("a.pdf").length,
    spreadRows:document.querySelectorAll(".list article").length,
    saveDisabled:document.querySelector(".hero button")?.disabled??null,
    signedIn:!!localStorage.getItem("mars-active-account"),
    loading:document.body.textContent.includes("Загружаем"),
    periodSettings:!!document.querySelector(".periodAdmin")
   }))));
  }catch{}
 }
 process.exitCode=1;
})
 .finally(async()=>{if(browser)browser.disconnect();await pool.end()});
