// Browser smoke test on an already migrated disposable restored database.
// It NEVER starts or contacts the live web application.
const assert=require("node:assert/strict");
const crypto=require("node:crypto");
const bcrypt=require("bcryptjs");
const {Pool}=require("pg");
const puppeteer=require("puppeteer-core");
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
async function saveSpread(page,audience,n=1){
 mark("admin "+audience+" / spread settings");
 await goto(page,"/admin/spreads");
 if(audience==="senior"){
  await page.waitForFunction(()=>Array.from(document.querySelectorAll(".toolbar button")).some(b=>b.textContent.includes("8–11")));
  await page.evaluate(()=>Array.from(document.querySelectorAll(".toolbar button")).find(b=>b.textContent.includes("8–11")).click());
 }
 await page.waitForFunction((level,count)=>document.querySelector(".toolbar button.active")?.textContent.includes(level)&&document.querySelectorAll(".list article").length===count&&document.querySelector(".hero button")?.disabled===false&&!!document.querySelector(".list article input[type=checkbox]"),{},audience==="senior"?"8–11":"5–7",audience==="senior"?45:38);
 mark("admin "+audience+" / toggle spread "+n);
 const row=(await page.$$(".list article"))[n-1];
 assert.ok(row);
 const checked=await row.$eval("input[type=checkbox]",el=>el.checked);
 if(!checked)await (await row.$(".toggle span")).click();
 await page.waitForFunction(number=>document.querySelectorAll(".list article")[number-1]?.querySelector("input[type=checkbox]")?.checked===true,{},n);
 mark("admin "+audience+" / save spread");
 const [response]=await Promise.all([
  page.waitForResponse(r=>new URL(r.url()).pathname==="/api/spread-assignments"&&r.request().method()==="PUT"),
  page.click(".hero button")
 ]);
 assert.equal(response.status(),200,"Spread settings API did not accept save");
 const result=await query("SELECT visible FROM spread_assignments WHERE period_id=$1 AND audience=$2 AND page_number=$3",[next,audience,n]);
 assert.equal(result[0].visible,true,"Admin did not open spread");
 console.log("BROWSER_OK: admin opened "+audience+" spread "+n);
}
async function assertNoExpand(page,label){
 // Allow hydration and DOM observers to settle; do not mistake server HTML for hydrated UI.
 await sleep(900);
 const state=await page.evaluate(()=>({
  fields:document.querySelectorAll(".page textarea").length,
  editable:!document.querySelector(".page textarea")?.readOnly&&!document.querySelector(".page textarea")?.disabled,
  enhanced:document.querySelectorAll(".expandFieldButton,.fieldFullscreen,.plannerModalOpen,.expandableField,[data-desktop-enhanced]").length
 }));
 assert.ok(state.fields>0&&state.editable,"Missing editable field in "+label);
 assert.equal(state.enhanced,0,"Obsolete expansion controls still mounted in "+label);
 console.log("NO_EXPAND_UI_OK: "+label);
}
async function answer(page,account,senior,unique=false){
 const label=unique?"senior unique":senior?"senior shared":"middle";
 mark(label+" / open spread");
 const route=unique?"/senior/unique?page=29":"/book?page=1&mode=student"+(senior?"&senior=1":"");
 await goto(page,route);
 assert.equal(new URL(page.url()).pathname,unique?"/senior/unique":"/book","Opened spread is inaccessible");
 mark(label+" / load field values");
 await page.waitForFunction(()=>document.documentElement.dataset.marsPlannerReady==="1");
 const field=unique?"mars-senior-p29-projects":"mars-"+(senior?"senior-shared":"book")+"-p1-project-a";
 const marker="BROWSER CHECK "+(senior?"SENIOR":"MIDDLE")+" "+crypto.randomBytes(4).toString("hex");
 mark(label+" / enter and save answer");
 await page.waitForSelector(".page textarea");
 await assertNoExpand(page,label);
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
 await assertNoExpand(page,label+" after reload");
 console.log("NO_EXPAND_SAVE_RELOAD_OK: "+label);
 return marker;
}
(async()=>{
 assert.equal((await query("SELECT current_database() AS name"))[0].name,name);
 assert.equal((await query("SELECT active_period_id FROM planner_period_state"))[0].active_period_id,next);
 browser=await puppeteer.connect({browserWSEndpoint:browserEndpoint});
 const middle=(await query("SELECT id,student_id FROM users WHERE is_active AND planner_type='middle' ORDER BY id LIMIT 1"))[0];
 const senior=(await query("SELECT id,student_id FROM users WHERE is_active AND planner_type='senior' ORDER BY id LIMIT 1"))[0];
 const admin=(await query("SELECT id,login FROM admins WHERE is_active AND login='admin' LIMIT 1"))[0];
 assert.ok(middle&&senior&&admin,"Missing disposable identities");
 const hash=await bcrypt.hash(password,10);
 await pool.query("UPDATE users SET password_hash=$1 WHERE id IN ($2,$3)",[hash,middle.id,senior.id]);
 await pool.query("UPDATE admins SET password_hash=$1 WHERE id=$2",[hash,admin.id]);
 step="admin test login";
 const a=await login(admin.login,"/admin",false);
 await saveSpread(a.page,"middle");await saveSpread(a.page,"senior");await saveSpread(a.page,"senior",29);
 await a.context.close();
 step="middle student mobile";
 const m=await login(middle.student_id,"/student",true);
 await answer(m.page,middle,false);await m.context.close();
 step="senior student desktop";
 const s=await login(senior.student_id,"/senior/cabinet-preview",false);
 await answer(s.page,senior,true);
 await s.page.setViewport({width:390,height:844,isMobile:true,hasTouch:true});
 await answer(s.page,senior,true,true);
 await s.context.close();
 console.log("NO_EXPAND_BROWSER_PASS");
})().catch(err=>{
 console.error("NO_EXPAND_BROWSER_FAILED at "+step+": "+err.name+" "+String(err.message||"").split("\n")[0]);
 process.exitCode=1;
}).finally(async()=>{if(browser)browser.disconnect();await pool.end()});
