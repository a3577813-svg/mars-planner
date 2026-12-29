// Root-owned launcher. Start Chromium under the same OS identity used by the
// existing production PDF generator, but with a fresh temporary profile.
// No production cookie, URL, database connection or application secret.
const fs=require("node:fs");
const path=require("node:path");
const {launch}=require("/opt/mars-planner/node_modules/puppeteer-core");
const dest=process.argv[2],bin=process.argv[3];
if(process.getuid()!==0||!/^\/var\/tmp\/mars-browser-launch\.[A-Za-z0-9]+\/endpoint$/.test(dest||"")||!bin||!path.isAbsolute(bin))throw Error("Invalid isolated browser launch");
let browser;
let stopping=false;
async function stop(){
 if(stopping)return;
 stopping=true;
 try{await browser?.close()}finally{fs.rmSync(dest,{force:true});process.exit(0)}
}
process.on("SIGTERM",()=>void stop());
process.on("SIGINT",()=>void stop());
(async()=>{
 browser=await launch({executablePath:bin,headless:true,dumpio:true,timeout:45000,args:[
  "--no-sandbox","--disable-setuid-sandbox","--disable-dev-shm-usage","--disable-background-networking",
  "--disable-sync","--no-first-run","--no-proxy-server","--remote-debugging-address=127.0.0.1"
 ]});
 const endpoint=browser.wsEndpoint();
 if(!/^ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[a-f0-9-]+$/.test(endpoint))throw Error("Expected loopback-only browser endpoint");
 browser.on("disconnected",()=>void stop());
 fs.writeFileSync(dest+".tmp",endpoint,{mode:0o600,flag:"wx"});
 fs.renameSync(dest+".tmp",dest);
 console.log("ISOLATED_CHROMIUM_READY");
 await new Promise(()=>{});
})().catch(async error=>{
 console.error("CHROMIUM_LAUNCH_FAILED:",error.message);
 try{await browser?.close()}finally{process.exit(1)}
});
