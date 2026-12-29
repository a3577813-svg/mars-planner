import {periodRoute,currentPeriodId} from "../../../lib/period-server";
import path from "path";
import {periodPdfDir,streamPdf} from "../../../lib/period-pdf";
import {NextResponse} from "next/server";
import {getCurrentAdmin} from "../../../lib/admin-session";

export const runtime="nodejs";

async function handleGET(){
  try{
    const admin=await getCurrentAdmin();

    if(!admin){
      return NextResponse.json(
        {ok:false,error:"Необходима авторизация администратора"},
        {status:401}
      );
    }

    const periodId=currentPeriodId();
    const filePath=path.join(periodPdfDir(periodId),"all-submissions.pdf");
    return streamPdf(filePath,"mars-"+periodId+"-all-submissions.pdf",true);
  }catch(error){
    console.error("Admin all submissions PDF GET error:",error);

    return NextResponse.json(
      {ok:false,error:"Ошибка сервера"},
      {status:500}
    );
  }
}

export const GET=periodRoute("admin",false,handleGET);

export const dynamic="force-dynamic";
