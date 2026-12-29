import {cookies} from "next/headers";
import {NextResponse} from "next/server";
import {db} from "../../../lib/db";
import {getCurrentStudent} from "../../../lib/session";
import {periodRoute,currentPeriodId,afterPeriodCommit,periodJob} from "../../../lib/period-server";
import {generatePlannerPdf} from "../../../lib/generate-planner-pdf";
import {generateAllSubmissionsPdf} from "../../../lib/generate-all-submissions-pdf";
export const runtime="nodejs";
export const dynamic="force-dynamic";

const handlePOST=async()=>{
 const student=await getCurrentStudent();
 if(!student)return NextResponse.json({ok:false,error:"Необходима авторизация"},{status:401});
 const sessionToken=cookies().get("mars_session")?.value;
 if(!sessionToken)return NextResponse.json({ok:false,error:"Сессия ученика не найдена"},{status:401});
 const periodId=currentPeriodId(),studentId=student.student_id,plannerType=student.planner_type;
 const initial=await db.query(
  `INSERT INTO planner_submissions(student_id,planner_type,status,submitted_at,updated_at,pdf_path)
   VALUES($1,$2,'generating',NOW(),NOW(),NULL)
   ON CONFLICT(period_id,student_id,planner_type) DO UPDATE SET status='generating',updated_at=NOW()
   WHERE planner_submissions.status<>'generating'
   RETURNING status,submitted_at,pdf_path`,[studentId,plannerType]);
 if(!initial.rows[0])return NextResponse.json({ok:false,error:"PDF уже формируется"},{status:409});
 afterPeriodCommit(()=>{
  void (async()=>{
   try{
    const pdf=await generatePlannerPdf({studentId,plannerType,sessionToken,periodId});
    await periodJob(periodId,()=>db.query(
       "UPDATE planner_submissions SET status='submitted',submitted_at=NOW(),updated_at=NOW(),pdf_path=$1 WHERE period_id=mars_request_period() AND student_id=$2 AND planner_type=$3",
       [pdf.finalPath,studentId,plannerType]),true);
    console.log("Planner PDF ready:",periodId,studentId);
    // Aggregate generation is serialized and its output is period-specific.
    try{await generateAllSubmissionsPdf(periodId)}catch(error){console.error("Period aggregate PDF failed",error)}
   }catch(error){
    console.error("Period PDF failed",periodId,studentId,error);
    try{await periodJob(periodId,()=>db.query(
       "UPDATE planner_submissions SET status='error',updated_at=NOW() WHERE period_id=mars_request_period() AND student_id=$1 AND planner_type=$2",
       [studentId,plannerType]),true)}catch(e){console.error("PDF status update failed",e)}
   }
  })();
 });
 return NextResponse.json({ok:true,studentId,plannerType,submission:initial.rows[0]},{status:202});
};
const handleGET=async()=>{
 const student=await getCurrentStudent();
 if(!student)return NextResponse.json({ok:false,error:"Необходима авторизация"},{status:401});
 const result=await db.query("SELECT status,submitted_at,pdf_path FROM planner_submissions WHERE period_id=mars_request_period() AND student_id=$1 AND planner_type=$2 LIMIT 1",[student.student_id,student.planner_type]);
 return NextResponse.json({ok:true,submission:result.rows[0]||null});
};
export const POST=periodRoute("student",true,handlePOST);
export const GET=periodRoute("student",false,handleGET);
