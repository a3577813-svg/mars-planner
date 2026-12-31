// The only DB modifications are test account password/session on a fresh
// clone of the disposable second-semester DB. Screenshots use mock API data;
// no real student names, answers, comments or photos are pictured.
const assert=require("node:assert/strict");
const crypto=require("node:crypto");
const {Pool}=require("pg");
const bcrypt=require("bcryptjs");
const puppeteer=require("puppeteer-core");
const name=process.env.PGDATABASE,origin=process.env.MARS_PDF_ORIGIN,ws=process.env.MARS_TEST_BROWSER_WS;
assert.match(name||"",/^mars_planner_periods_test_\d{8}_\d{6}$/);
assert.equal(process.env.PGUSER,"postgres");
assert.equal(process.env.PGHOST,"/var/run/postgresql");
assert.ok(!process.env.DATABASE_URL);
assert.equal(origin,"http://127.0.0.1:3107");
assert.match(ws||"",/^ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[a-f0-9-]+$/);
const pool=new Pool({host:"/var/run/postgresql",user:"postgres",database:name,max:1});
let browser,step="preflight",page;
const nextDay=(n)=>{const d=new Date();d.setDate(d.getDate()+n);return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0")};
const fixtureAccess=[1,2,3,6,7,10,14,21,28,36,37];
const fixtureVisible=fixtureAccess.filter(n=>n!==7);
const assignments=Array.from({length:38},(_,i)=>({page:i+1,visible:fixtureVisible.includes(i+1),start:i===36?nextDay(10):"",end:"",week:""}));
const entries=[
 {field_key:"mars-book-p1-project-a",value:"Учебный пример идеи"},
 {field_key:"mars-book-p1-project-b",value:"Учебный пример ответа"},
 {field_key:"mars-book-p1-team",value:"Команда"},
 {field_key:"mars-book-p2-takeaway",value:"Моя идея"},
 {field_key:"mars-book-p6-plan",value:"Пример плана проектной команды"}
];
const attachments=[{attachment_key:"middle-p6-fixture",has_image:true,caption:"Учебное фото"}];
let mock=false,closed=false,submitCount=0,submission=null;
function fixture(url,method){
 if(url.pathname==="/api/planner"&&method==="GET")return {ok:true,studentId:"ID00000000",plannerType:"middle",entries:closed?[]:entries,attachments:closed?[]:attachments};
 if(url.pathname==="/api/student/access"&&method==="GET")return {ok:true,plannerType:"middle",studentId:"ID00000000",displayName:"Алекс",allowedPages:closed?[]:fixtureAccess};
 if(url.pathname==="/api/spread-assignments"&&url.searchParams.get("audience")==="middle"&&method==="GET")return {ok:true,assignments:closed?assignments.map(a=>({...a,visible:false})):assignments};
 if(url.pathname==="/api/student/comment"&&method==="GET")return {ok:true,comment:closed?"":"Отличное начало! Вернись к идее и подумай, кому она поможет."};
 if(url.pathname==="/api/calendar"&&method==="GET")return {ok:true,events:closed?[]:[
  {id:"1",title:"Проектная мастерская",start:nextDay(2),icon:"🚀"},
  {id:"2",title:"Работа над проектом",start:nextDay(6),end:nextDay(8),icon:"📚"},
  {id:"3",title:"Встреча с тьютором",start:nextDay(12),icon:"🤝"}
 ]};
 if(url.pathname==="/api/planner/submit"){
  if(method==="POST"){submitCount++;submission={status:"generating",submitted_at:null,pdf_path:null};return {ok:true,submission}}
  if(method==="GET"){if(submission?.status==="generating")submission={status:"submitted",submitted_at:new Date().toISOString(),pdf_path:"synthetic.pdf"};return {ok:true,submission}}
 }
 return null;
}
async function ready(view){
 await page.waitForFunction(v=>document.querySelector('[data-middle-view="'+v+'"]')&&!document.querySelector(".middle-state"),{},view);
}
async function go(route,view){
 await page.goto(origin+route,{waitUntil:"domcontentloaded"});
 await ready(view);
}
async function dimensions(width,height){
 await page.setViewport({width,height,deviceScaleFactor:1});
 await new Promise(r=>setTimeout(r,200));
 const d=await page.evaluate(()=>({w:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth,strip:document.querySelector(".mars-period-strip")?.getBoundingClientRect().height||0,hero:document.querySelector(".middle-hero")?.getBoundingClientRect().width||0}));
 assert.ok(d.scroll<=d.w+2,"Horizontal page overflow at "+width+": "+JSON.stringify(d));
 assert.ok(d.strip>0&&d.strip<90,"Period strip not compact");
 if(width<=780){
  const n=await page.evaluate(()=>{
   const nav=document.querySelector(".cabinetNav"),side=document.querySelector(".cabinetSidebar"),cosmos=document.querySelector(".cabinetCosmos");
   const r=nav.getBoundingClientRect(),links=[...nav.querySelectorAll("a")];
   return {count:links.length,visible:links.every(a=>{const b=a.getBoundingClientRect();return b.left>=r.left-1&&b.right<=r.right+1&&b.top>=r.top-1&&b.bottom<=r.bottom+1&&b.height>=43&&a.scrollWidth<=a.clientWidth+1;}),sidebarHeight:side.getBoundingClientRect().height,cosmosHidden:getComputedStyle(cosmos).display==="none",noScroll:nav.scrollWidth<=nav.clientWidth+1};
  });
  assert.equal(n.count,6,"Expected all six mobile navigation items");
  assert.ok(n.visible&&n.cosmosHidden&&n.noScroll&&n.sidebarHeight<=235,"Mobile menu is not fully visible and compact: "+JSON.stringify(n));
  console.log("MIDDLE_MOBILE_MENU_PASS",width,Math.round(n.sidebarHeight),"px");
 }
 console.log("MIDDLE_LAYOUT_OK",width,height);
}
async function screenshot(file){
 await page.evaluate(()=>window.scrollTo(0,0));
 await page.waitForFunction(()=>Array.from(document.querySelectorAll(".middle-hero img")).every(x=>x.complete&&x.naturalWidth>0));
 await page.screenshot({path:file,fullPage:true});
}
(async()=>{
 assert.equal((await pool.query("SELECT current_database() AS name")).rows[0].name,name);
 assert.equal((await pool.query("SELECT active_period_id FROM planner_period_state WHERE singleton")).rows[0].active_period_id,"2026-2027-s2");
 const pupil=(await pool.query("SELECT id,student_id FROM users WHERE is_active AND planner_type='middle' ORDER BY id LIMIT 1")).rows[0];
 assert.ok(pupil);
 const password=crypto.randomBytes(24).toString("base64url");
 await pool.query("UPDATE users SET password_hash=$1 WHERE id=$2",[await bcrypt.hash(password,10),pupil.id]);
 browser=await puppeteer.connect({browserWSEndpoint:ws});
 const context=await browser.createBrowserContext();
 page=await context.newPage();
 page.setDefaultTimeout(25000);
 page.on("pageerror",err=>console.log("MIDDLE_PAGE_ERROR",err.name));
 await page.setViewport({width:390,height:844,deviceScaleFactor:1});
 await page.setRequestInterception(true);
 page.on("request",r=>{
  const u=new URL(r.url());
  if(u.origin===origin){
   const f=mock?fixture(u,r.method()):null;
   if(f)void r.respond({status:200,contentType:"application/json",body:JSON.stringify(f)}).catch(()=>{});
   else if(mock&&!["GET","HEAD"].includes(r.method()))void r.abort().catch(()=>{});
   else void r.continue().catch(()=>{});
  }else if(u.protocol==="data:"||u.protocol==="blob:")void r.continue().catch(()=>{});
  else void r.abort().catch(()=>{});
 });
 step="actual student login and active-period APIs";
 await page.goto(origin+"/",{waitUntil:"domcontentloaded"});
 await page.type("input[name=login]",pupil.student_id);
 await page.type("input[name=password]",password);
 await Promise.all([page.waitForNavigation({waitUntil:"domcontentloaded"}),page.click("button[type=submit]")]);
 assert.equal(new URL(page.url()).pathname,"/student");
 await ready("home");
 const expected=await page.evaluate(async()=>{
  const [a,b]=await Promise.all([fetch("/api/student/access").then(r=>r.json()),fetch("/api/spread-assignments?audience=middle").then(r=>r.json())]);
  if(!a.ok||!b.ok)throw Error("Actual API unavailable");
  return a.allowedPages.map(Number).filter(n=>b.assignments.find(item=>item.page===n)?.visible!==false).sort((a,b)=>a-b);
 });
 await go("/student?view=planner","planner");
 const actual=await page.$$eval(".middle-grid.all [data-spread]",els=>els.map(el=>Number(el.dataset.spread)));
 assert.deepEqual(actual,expected);
 const open=await page.$(".middle-grid.all a[data-spread]");
 if(open){
  const href=await open.evaluate(el=>el.getAttribute("href"));
  assert.match(href,/^\/book(?:-next\d*)?\?page=\d+&mode=student$/);
  await Promise.all([page.waitForNavigation({waitUntil:"domcontentloaded"}),open.click()]);
  assert.equal(new URL(page.url()).pathname,new URL(href,origin).pathname);
  await page.waitForFunction(()=>document.documentElement.dataset.marsPlannerReady==="1");
 }
 console.log("ACTUAL_MIDDLE_API_AND_SPREAD_NAVIGATION_OK");
 await go("/student","home");
 assert.ok(await page.$('.mars-period-strip a[href="/archive?role=student"]'));
 console.log("ACTUAL_ARCHIVE_LINK_OK");
 // Explicitly switch to mock mode before ANY screenshot.
 step="synthetic cabinet, desktop and mobile";
 mock=true;
 await go("/student","home");
 await page.waitForFunction(()=>document.querySelector(".cabinetGreeting")?.textContent.includes("Алекс"));
 await dimensions(1440,900);
 await screenshot("cabinet-desktop.png");
 await dimensions(390,844);
 await screenshot("cabinet-mobile.png");
 await dimensions(320,800);
 await dimensions(390,844);
 await page.click('.cabinetNav a[href="/student?view=planner"]');
 await ready("planner");
 assert.deepEqual(await page.$$eval(".middle-grid.all [data-spread]",els=>els.map(el=>Number(el.dataset.spread))),fixtureVisible);
 assert.equal(await page.$eval('[data-spread="37"]',el=>el.tagName),"ARTICLE");
 assert.equal(await page.$eval('[data-spread="1"]',el=>el.classList.contains("done")),true);
 assert.equal(await page.$eval('[data-spread="2"]',el=>el.classList.contains("progress")),true);
 assert.equal(await page.$('[data-spread="7"]'),null);
 await dimensions(390,844);await screenshot("planner-mobile.png");await dimensions(320,800);await dimensions(1440,900);await screenshot("planner-desktop.png");
 step="anchor menu and synthetic PDF status";
 await page.click('.cabinetNav a[href="/student#comments"]');await ready("home");
 await page.waitForFunction(()=>document.querySelector("#comments")?.getBoundingClientRect().top<innerHeight);
 await page.click("#submit button.middle-primary");
 await page.waitForFunction(()=>document.querySelector("#submit")?.textContent.includes("Планёрка сдана"));
 assert.equal(submitCount,1);
 assert.ok(await page.$('#submit a[href="/api/planner/pdf"]'));
 console.log("MIDDLE_MENU_AND_SUBMISSION_UI_OK");
 step="closed semester fixture";
 closed=true;submission=null;
 await go("/student","home");await dimensions(1440,900);
 assert.equal(await page.$(".middle-grid [data-spread]"),null);
 assert.equal(await page.$eval("#submit button",el=>el.disabled),true);
 await screenshot("closed-desktop.png");
 await go("/student?view=planner","planner");await dimensions(320,800);
 assert.ok(await page.$(".middle-empty"));
 console.log("MIDDLE_CLOSED_SEMESTER_OK");
 await context.close();
 console.log("MIDDLE_BROWSER_PASS: actual login/access, 1440/390/320 layouts, navigation, empty state and simulated PDF");
})().catch(err=>{
 console.error("MIDDLE_BROWSER_FAILED at "+step+": "+err.name+" "+String(err.message||"").split("\n")[0]);
 process.exitCode=1;
}).finally(async()=>{if(browser)browser.disconnect();await pool.end()});
