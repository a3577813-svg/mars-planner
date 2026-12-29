import fs from "node:fs";
import path from "node:path";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {PDFDocument,StandardFonts,rgb} from "pdf-lib";
import {db} from "./db";
import {periodJob} from "./period-server";
import {periodPdfDir,pdfExists} from "./period-pdf";

let queue:Promise<unknown>=Promise.resolve();
export function generateAllSubmissionsPdf(periodId:string){
 const job=queue.catch(()=>{}).then(()=>build(periodId));
 queue=job;
 return job;
}
async function build(periodId:string){
 // Hold the period lock until the aggregate finishes so rollover cannot
 // race a rebuild or leave links pointing at different periods.
 return periodJob(periodId,async()=>{
  const result=await db.query("SELECT student_id,planner_type,submitted_at,pdf_path FROM planner_submissions WHERE period_id=mars_request_period() AND status='submitted' AND pdf_path IS NOT NULL ORDER BY submitted_at");
  const submissions=result.rows.filter(row=>pdfExists(row.pdf_path));
  const outDir=periodPdfDir(periodId);fs.mkdirSync(outDir,{recursive:true});
  const temp=fs.mkdtempSync(path.join(outDir,"aggregate-"));
  const outPath=path.join(outDir,"all-submissions.pdf");
  try{
   if(!submissions.length)throw new Error("No submitted PDFs");
   const inputs:string[]=[];
   for(let i=0;i<submissions.length;i++){
    const row=submissions[i];
    const cover=await PDFDocument.create(),font=await cover.embedFont(StandardFonts.Helvetica);
    const page=cover.addPage([595.28,841.89]);
    const safe=(v:unknown)=>String(v).replace(/[^\x20-\x7e]/g,"?");
    ["MARS PLANNER",periodId,"ID: "+safe(row.student_id),"Planner: "+(row.planner_type==="middle"?"5-7":"8-11"),"Submitted: "+new Date(row.submitted_at).toISOString()].forEach((line,j)=>page.drawText(line,{x:60,y:750-55*j,font,size:j===0?22:14,color:rgb(.25,.14,.5)}));
    const file=path.join(temp,i+".pdf");fs.writeFileSync(file,await cover.save());
    inputs.push(file,String(row.pdf_path));
   }
   const output=path.join(temp,"all.pdf");
   await promisify(execFile)("gs",["-dSAFER","-sDEVICE=pdfwrite","-dNOPAUSE","-dBATCH","-dQUIET","-sOutputFile="+output,"-f",...inputs]);
   fs.renameSync(output,outPath);
   return {outPath,count:submissions.length};
  }finally{fs.rmSync(temp,{recursive:true,force:true})}
 });
}
