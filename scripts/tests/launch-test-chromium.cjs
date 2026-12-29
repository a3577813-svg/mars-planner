// Root-owned launcher. Start a fresh Chromium profile under the same OS
// identity as the existing PDF generator. No production cookie or DB access.
const fs=require("node:fs");
const path=require("node:path");
const {spawn}=require("node:child_process");
const puppeteer=require("/opt/mars-planner/node_modules/puppeteer-core");
const dest=process.argv[2],bin=process.argv[3];
if(process.getuid()!==0||!/^\/var\/tmp\/mars-browser-launch\.[A-Za-z0-9]+\/endpoint$/.test(dest||"")||!bin||!path.isAbsolute(bin))throw Error("Invalid isolated browser launch");
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let browser,child,profile,stopping=false,childError;
async function stop(code=0){
 if(stopping)return;
 stopping=true;
 try{
  if(browser)await Promise.race([browser.close().catch(()=>{}),sleep(4000)]);
  if(child?.pid&&child.exitCode===null&&child.signalCode===null){
   try{process.kill(-child.pid,"SIGTERM")}catch{}
   for(let i=0;i<20&&child.exitCode===null&&child.signalCode===null;i++)await sleep(100);
   if(child.exitCode===null&&child.signalCode===null)try{process.kill(-child.pid,"SIGKILL")}catch{}
  }
 }finally{
  fs.rmSync(dest,{force:true});
  if(profile)fs.rmSync(profile,{recursive:true,force:true});
  process.exit(code);
 }
}
process.on("SIGTERM",()=>void stop());
process.on("SIGINT",()=>void stop());
(async()=>{
 // Snap has a private /tmp namespace and may not see Puppeteer's temporary
 // profile. Use the root user's Snap common directory if it is available;
 // it is readable/writable by confined Chromium and the launch process.
 const common="/root/snap/chromium/common";
 const base=fs.existsSync(common)?common:path.dirname(dest);
 profile=fs.mkdtempSync(path.join(base,"mars-isolated-"));
 fs.chmodSync(profile,0o700);
 const args=puppeteer.defaultArgs({headless:true,userDataDir:profile,args:[
  "--no-sandbox","--disable-setuid-sandbox","--disable-dev-shm-usage","--disable-gpu",
  "--disable-background-networking","--disable-sync","--no-first-run","--no-proxy-server",
  "--remote-debugging-address=127.0.0.1","--remote-debugging-port=0",
  "about:blank"
 ]});
 child=spawn(bin,args,{cwd:base,detached:true,stdio:["ignore","pipe","pipe"]});
 child.on("error",error=>{childError=error});
 let emitted="";
 function output(chunk){
  process.stderr.write(chunk);
  emitted=(emitted+chunk.toString()).slice(-16000);
 }
 child.stdout.on("data",output);
 child.stderr.on("data",output);
 // Do not require the Snap wrapper to forward the DevTools stdout message.
 // Chromium writes the selected port and browser path to its own profile.
 const activePort=path.join(profile,"DevToolsActivePort");
 let endpoint;
 for(let i=0;i<180&&!endpoint;i++){
  if(childError)throw childError;
  if(child.exitCode!==null||child.signalCode!==null)throw Error("Chromium exited: "+child.exitCode+" "+(child.signalCode||""));
  try{
   const [port,route]=fs.readFileSync(activePort,"utf8").trim().split(/\r?\n/);
   if(/^\d+$/.test(port)&&/^\/devtools\/browser\/[a-f0-9-]+$/.test(route))endpoint="ws://127.0.0.1:"+port+route;
  }catch{}
  endpoint=endpoint||emitted.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[a-f0-9-]+)/)?.[1];
  if(!endpoint)await sleep(250);
 }
 if(!endpoint)throw Error("No DevTools endpoint in Snap profile or Chromium output");
 if(!/^ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[a-f0-9-]+$/.test(endpoint))throw Error("Expected loopback-only browser endpoint");
 browser=await puppeteer.connect({browserWSEndpoint:endpoint});
 browser.on("disconnected",()=>void stop());
 fs.writeFileSync(dest+".tmp",endpoint,{mode:0o600,flag:"wx"});
 fs.renameSync(dest+".tmp",dest);
 console.log("ISOLATED_CHROMIUM_READY");
 await new Promise(()=>{});
})().catch(error=>{
 console.error("CHROMIUM_LAUNCH_FAILED:",error.message);
 void stop(1);
});
