import fs from "node:fs";
import path from "node:path";
import {Readable} from "node:stream";
export function periodPdfDir(periodId:string){
 if(!/^\d{4}-\d{4}-s[12]$/.test(periodId))throw new Error("Invalid period ID");
 return path.join(process.env.MARS_SUBMISSIONS_DIR||"/opt/mars-planner/storage/submissions",periodId);
}
export function legacyPdfDir(){return process.env.MARS_SUBMISSIONS_DIR||"/opt/mars-planner/storage/submissions"}
export function pdfExists(value:unknown){
 try{return typeof value==="string"&&fs.statSync(value).isFile()&&fs.statSync(value).size>0}catch{return false}
}
export function streamPdf(filePath:string,fileName:string,download=false){
 if(!pdfExists(filePath))return Response.json({ok:false,error:"Файл PDF не найден"},{status:404});
 const stream=Readable.toWeb(fs.createReadStream(filePath)) as ReadableStream<Uint8Array>;
 return new Response(stream,{headers:{"Content-Type":"application/pdf","Content-Length":String(fs.statSync(filePath).size),"Content-Disposition":(download?"attachment":"inline")+'; filename="'+fileName.replace(/[^\w.-]/g,"_")+'"',"Cache-Control":"no-store"}});
}
