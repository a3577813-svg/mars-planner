import fs from "fs";
import path from "path";
import {execFile} from "child_process";
import {promisify} from "util";
import puppeteer,{type Browser} from "puppeteer-core";
import {PDFDocument} from "pdf-lib";
import {db} from "./db";
import {periodJob} from "./period-server";
import {periodPdfDir} from "./period-pdf";

const execFileAsync=promisify(execFile);

type PlannerType="middle"|"senior";

function pageUrl(plannerType:PlannerType,page:number){
  if(plannerType==="senior"){
    if(page<=28){
      if(page<=12)return `/book?page=${page}&mode=student&senior=1&pdf=1`;
      if(page<=15)return `/book-next?page=${page}&mode=student&senior=1&pdf=1`;
      if(page<=18)return `/book-next2?page=${page}&mode=student&senior=1&pdf=1`;
      if(page<=21)return `/book-next3?page=${page}&mode=student&senior=1&pdf=1`;
      if(page<=24)return `/book-next4?page=${page}&mode=student&senior=1&pdf=1`;
      if(page<=27)return `/book-next5?page=${page}&mode=student&senior=1&pdf=1`;
      return `/book-next6?page=${page}&mode=student&senior=1&pdf=1`;
    }

    if(page<=31)return `/senior/unique?page=${page}&pdf=1`;
    if(page<=34)return `/senior/unique2?page=${page}&pdf=1`;
    if(page<=37)return `/senior/unique3?page=${page}&pdf=1`;
    if(page<=40)return `/senior/unique4?page=${page}&pdf=1`;
    if(page<=43)return `/senior/unique5?page=${page}&pdf=1`;

    if(page===44)return `/book-next9?page=37&mode=student&senior=1&pdf=1`;
    if(page===45)return `/book-next9?page=38&mode=student&senior=1&pdf=1`;
  }

  if(page<=12)return `/book?page=${page}&mode=student&pdf=1`;
  if(page<=15)return `/book-next?page=${page}&mode=student&pdf=1`;
  if(page<=18)return `/book-next2?page=${page}&mode=student&pdf=1`;
  if(page<=21)return `/book-next3?page=${page}&mode=student&pdf=1`;
  if(page<=24)return `/book-next4?page=${page}&mode=student&pdf=1`;
  if(page<=27)return `/book-next5?page=${page}&mode=student&pdf=1`;
  if(page<=30)return `/book-next6?page=${page}&mode=student&pdf=1`;
  if(page<=33)return `/book-next7?page=${page}&mode=student&pdf=1`;
  if(page<=36)return `/book-next8?page=${page}&mode=student&pdf=1`;
  return `/book-next9?page=${page}&mode=student&pdf=1`;
}

export async function generatePlannerPdf({
  studentId,
  plannerType,
  password,
  sessionToken,periodId,
  browser:providedBrowser
}:{
  studentId:string;
  plannerType:PlannerType;
  password?:string;
  sessionToken?:string;
  periodId:string;
  // Allow the isolated smoke test to use a browser launched by the OS
  // account permitted to run Chromium. Normal submission owns its browser.
  browser?:Browser;
}){
  const accessResult=await periodJob(periodId,()=>db.query(
    `SELECT allowed_pages
     FROM student_planner_access
     WHERE period_id=mars_request_period() AND student_id=$1
     LIMIT 1`,
    [studentId]
  ));

  const maxPage=plannerType==="senior"?45:38;

  const allowedPages:number[]=accessResult.rows[0]?.allowed_pages
    ??Array.from({length:maxPage},(_,i)=>i+1);

  if(!allowedPages.length)throw new Error("Нет доступных разворотов для PDF");
  const outDir=periodPdfDir(periodId);
  const origin=process.env.MARS_PDF_ORIGIN||"https://planner.nastianet.ru";
  fs.mkdirSync(outDir,{recursive:true});

  const safeStudent=encodeURIComponent(studentId);
  const finalName=`${safeStudent}-${plannerType}-final.pdf`;
  const finalPath=path.join(outDir,finalName);

  const tempDir=path.join(outDir,`${safeStudent}-${plannerType}-parts`);
  fs.rmSync(tempDir,{recursive:true,force:true});
  fs.mkdirSync(tempDir,{recursive:true});

  const browser=providedBrowser??await puppeteer.launch({
    executablePath:process.env.MARS_CHROMIUM_PATH||"/usr/bin/chromium-browser",
    headless:true,
    args:[
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-dev-shm-usage"
    ]
  });

  // Never reuse another test or student session when using a shared browser.
  const context=providedBrowser?await browser.createBrowserContext():undefined;
  try{
    const page=context?await context.newPage():await browser.newPage();

    const pdfAccessSecret=fs.readFileSync(
      process.env.MARS_PDF_SECRET_FILE||"/root/mars_pdf_access_secret",
      "utf8"
    ).trim();

    // Never send the PDF bypass secret to a third-party host.
    await page.setRequestInterception(true);
    page.on("request",request=>{
      const url=request.url();
      if(url.startsWith("data:")||url.startsWith("blob:")){
        void request.continue().catch(()=>{});
      }else if(new URL(url).origin===new URL(origin).origin){
        void request.continue({headers:{...request.headers(),"x-mars-pdf-access":pdfAccessSecret}}).catch(()=>{});
      }else{
        void request.abort().catch(()=>{});
      }
    });

    await page.setViewport({
      width:1440,
      height:1000,
      deviceScaleFactor:1
    });

    await page.goto(
      origin,
      {waitUntil:"networkidle0"}
    );

    if(sessionToken){
      await page.setCookie({
        name:"mars_session",
        value:sessionToken,
        url:origin,
        path:"/",
        httpOnly:true,
        secure:origin.startsWith("https:"),
        sameSite:"Lax"
      });
    }else{
      if(!password){
        throw new Error("Для генерации PDF нужен password или sessionToken");
      }

      const loginResult=await page.evaluate(async({studentId,password})=>{
        const response=await fetch("/api/auth/login",{
          method:"POST",
          headers:{"Content-Type":"application/json"},
          credentials:"include",
          body:JSON.stringify({studentId,password})
        });

        return {
          ok:response.ok,
          text:await response.text()
        };
      },{studentId,password});

      if(!loginResult.ok){
        throw new Error(`PDF login failed: ${loginResult.text}`);
      }
    }

    await page.evaluate(({studentId,plannerType})=>{
      localStorage.setItem(
        "mars-active-account",
        plannerType==="senior"?"student8":"student7"
      );
      localStorage.setItem("mars-student-id",studentId);
    },{studentId,plannerType});

    for(const n of allowedPages){
      const url=`${origin}${pageUrl(plannerType,n)}`;

      await page.goto(url,{waitUntil:"networkidle0"});
      await page.emulateMediaType("print");

      await page.waitForFunction(()=>document.documentElement.dataset.marsPlannerReady==="1",{timeout:30000});
      await page.waitForFunction(()=>Array.from(document.querySelectorAll("[data-mars-attachment-state]")).every(el=>el.getAttribute("data-mars-attachment-state")==="ready"),{timeout:30000});
      const current=page.url();

      if(!current.includes(new URL(url).pathname)){
        throw new Error(`Не удалось открыть разворот ${n}: ${current}`);
      }

      const partPath=path.join(
        tempDir,
        `${String(n).padStart(2,"0")}.pdf`
      );

      await page.pdf({
        path:partPath,
        format:"A4",landscape:true,
        printBackground:true,
        margin:{
          top:"8mm",
          right:"8mm",
          bottom:"8mm",
          left:"8mm"
        }
      });
    }
  }finally{
    if(context)await context.close();
    else await browser.close();
  }

  const merged=await PDFDocument.create();

  for(const n of allowedPages){
    const partPath=path.join(
      tempDir,
      `${String(n).padStart(2,"0")}.pdf`
    );

    const bytes=fs.readFileSync(partPath);
    const part=await PDFDocument.load(bytes);
    const copied=await merged.copyPages(
      part,
      part.getPageIndices()
    );

    copied.forEach(page=>merged.addPage(page));
  }

  const mergedBytes=await merged.save();

  const uncompressedPath=path.join(
    outDir,
    `${safeStudent}-${plannerType}-uncompressed.pdf`
  );

  fs.writeFileSync(uncompressedPath,mergedBytes);

  await execFileAsync("gs",[
    "-sDEVICE=pdfwrite",
    "-dCompatibilityLevel=1.7",
    "-dPDFSETTINGS=/ebook",
    "-dNOPAUSE",
    "-dQUIET",
    "-dBATCH",
    `-sOutputFile=${finalPath}.new`,
    uncompressedPath
  ]);

  fs.renameSync(finalPath+".new",finalPath);
  fs.rmSync(uncompressedPath,{force:true});

  return {
    finalPath,
    finalName,
    tempDir,
    allowedPages
  };
}
