import {periodRoute} from "../../../lib/period-server";
import {rolloverPreview,rollover} from "../../../lib/period-rollover";
import {NextResponse} from "next/server";
export const dynamic="force-dynamic";
export const GET=periodRoute("admin",false,async()=>NextResponse.json({ok:true,enabled:process.env.MARS_ENABLE_PERIOD_TRANSITIONS==="1",...await rolloverPreview()}));
export const POST=periodRoute("admin",true,async request=>{
 if(process.env.MARS_ENABLE_PERIOD_TRANSITIONS!=="1")return NextResponse.json({ok:false,error:"Переключение отключено до проверки резервной копии и отдельного разрешения администратора."},{status:403});
 const body=await request.json().catch(()=>null);
 if(typeof body?.expected!=="string"||body.confirm!=="АРХИВИРОВАТЬ")return NextResponse.json({ok:false,error:"Требуется подтверждение"},{status:400});
 try{return NextResponse.json({ok:true,periodId:await rollover(body.expected,body.changes??[])})}
 catch(error){return NextResponse.json({ok:false,error:error instanceof Error?error.message:"Не удалось переключить период"},{status:409})}
},true);
