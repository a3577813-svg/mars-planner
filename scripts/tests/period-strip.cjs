// Render the actual component with synthetic session context and actual global
// CSS. No production account, database, network request, or student data.
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const React=require("react");
const {renderToStaticMarkup}=require("react-dom/server");
const ts=require("typescript");
let pathname="/admin";
const modulePath=require.resolve("next/navigation");
require.cache[modulePath]={id:modulePath,filename:modulePath,loaded:true,exports:{usePathname:()=>pathname}};
for(const ext of [".ts",".tsx"]){
 require.extensions[ext]=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,"utf8"),{
   compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}
 }).outputText,f);
}
const Runtime=require("../../app/components/PeriodRuntime.tsx").default;
const context={period:{id:"2026-2027-s1",start_year:2026,semester:1},actors:{admin:"admin:synthetic",student:"student:synthetic",staff:"staff:synthetic"}};
const css=fs.readFileSync(path.resolve(__dirname,"../../app/globals.css"),"utf8");
const mk=(ctx)=>renderToStaticMarkup(React.createElement(Runtime,{context:ctx},React.createElement("main",{id:"cabinet-probe",style:{minHeight:"100vh"}},"Cabinet")));
async function main(){
 const admin=mk(context);
 assert.match(admin,/<nav[^>]*class="mars-period-strip mars-period-strip-admin"/);
 assert.doesNotMatch(admin,/<aside/);
 assert.match(admin,/href="\/admin\/periods"/);
 assert.match(admin,/href="\/archive\?role=admin"/);
 assert(!mk(null).includes("mars-period-strip"));
 pathname="/";
 assert(!mk(context).includes("mars-period-strip"));
 if(process.argv.includes("--markup-only")){console.log("PERIOD_STRIP_MARKUP_OK");return}
 const chromium=process.env.MARS_CHROMIUM_PATH||"/usr/bin/chromium-browser";
 const browser=await require("puppeteer-core").launch({executablePath:chromium,headless:true,timeout:35000,args:["--no-sandbox","--disable-setuid-sandbox","--disable-dev-shm-usage","--disable-background-networking","--disable-sync","--no-first-run"]});
 try{
  const page=await browser.newPage();
  for(const [role,p] of [["admin","/admin"],["student","/student"],["student","/senior"],["student","/senior/cabinet-preview"],["staff","/teacher"],["staff","/methodist"]]){
   pathname=p;
   for(const width of [1440,390,320]){
    await page.setViewport({width,height:900,deviceScaleFactor:1});
    await page.setContent('<!doctype html><html lang="ru"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>'+css+'</style></head><body>'+mk(context)+'</body></html>');
    const measured=await page.evaluate(()=>{
     const nav=document.querySelector(".mars-period-strip");
     const rect=nav.getBoundingClientRect();
     const pageRect=document.querySelector("#cabinet-probe").getBoundingClientRect();
     return {height:rect.height,bottom:rect.bottom,top:pageRect.top,scrollWidth:document.documentElement.scrollWidth,width:innerWidth,links:Array.from(nav.querySelectorAll("a"),a=>a.getAttribute("href"))};
    });
    const limit=width>560?44:78;
    assert(measured.height>0&&measured.height<=limit,JSON.stringify({p,width,measured}));
    assert(measured.scrollWidth<=measured.width,JSON.stringify({p,width,measured}));
    assert(Math.abs(measured.top-measured.bottom)<1,JSON.stringify({p,width,measured}));
    assert.deepEqual(measured.links,role==="admin"?["/archive?role=admin","/admin/periods"]:["/archive?role="+role]);
    console.log("PERIOD_STRIP_OK",p,width,Math.round(measured.height)+"px");
   }
  }
  await page.emulateMediaType("print");
  assert(await page.$eval(".mars-period-strip",el=>getComputedStyle(el).display==="none"));
 }finally{await browser.close()}
 console.log("PERIOD_STRIP_BROWSER_PASS");
}
main().catch(e=>{console.error("PERIOD_STRIP_FAILED:",e.message);process.exitCode=1});
