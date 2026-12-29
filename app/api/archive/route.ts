import {NextResponse} from "next/server";
import {periodRoute} from "../../lib/period-server";
import {db} from "../../lib/db";
import {getCurrentStudent} from "../../lib/session";
import {getCurrentStaff} from "../../lib/staff-session";
import {getCurrentAdmin} from "../../lib/admin-session";
import {streamPdf,pdfExists} from "../../lib/period-pdf";
export const dynamic="force-dynamic";
export const runtime="nodejs";
const fail=(status:number,error:string)=>NextResponse.json({ok:false,error},{status});
export const GET=periodRoute("mixed",false,async request=>{
 const q=new URL(request.url).searchParams;
 const role=q.get("role")||"student",period=q.get("period"),student=q.get("student");
 const actorHeader=request.headers.get("x-mars-actor");
 if(actorHeader&&!actorHeader.startsWith(role+":"))return fail(403,"Неверная роль архива");
 let own:string|null=null,staffId:string|null=null;
 if(role==="student"){
  const actor=await getCurrentStudent();if(!actor)return fail(401,"Необходима авторизация");
  own=actor.student_id;
 }else if(role==="staff"){
  const actor=await getCurrentStaff();if(!actor||!["teacher","methodist"].includes(actor.role))return fail(401,"Необходима авторизация");
  staffId=String(actor.id);
 }else if(role==="admin"){
  if(!await getCurrentAdmin())return fail(401,"Необходима авторизация");
 }else return fail(400,"Некорректная роль");
 // A teacher/methodist sees only students assigned to them in that specific
 // archived period, not arbitrary IDs or the whole historic roster.
 const condition=`($1::text IS NULL OR p.student_id=$1) AND ($2::bigint IS NULL OR EXISTS(
   SELECT 1 FROM staff_student_assignments a WHERE a.period_id=p.period_id AND a.student_id=p.student_id AND a.staff_id=$2))`;
 if(!period){
  const result=await db.query(`SELECT t.id,t.start_year,t.semester,t.archived_at,COUNT(*)::int AS students
   FROM planner_periods t JOIN planner_period_students p ON p.period_id=t.id
   WHERE t.archived_at IS NOT NULL AND ${condition} GROUP BY t.id ORDER BY start_year DESC,semester DESC`,[own,staffId]);
  return NextResponse.json({ok:true,periods:result.rows});
 }
 const list=await db.query(`SELECT p.student_id,p.display_name,p.planner_type,p.grade,p.is_active FROM planner_period_students p
   JOIN planner_periods t ON t.id=p.period_id AND t.archived_at IS NOT NULL
   WHERE ${condition} AND p.period_id=$3 ORDER BY p.planner_type,p.display_name NULLS LAST,p.student_id`,[own,staffId,period]);
 const selected=own||student;
 if(!selected)return NextResponse.json({ok:true,students:list.rows});
 const membership=list.rows.find(row=>row.student_id===selected);
 if(!membership)return fail(404,"Запись архива не найдена или нет доступа");
 const params=[period,selected];
 if(q.get("pdf")){
  const result=await db.query("SELECT pdf_path FROM planner_submissions WHERE period_id=$1 AND student_id=$2 AND planner_type=$3 AND status='submitted'",[...params,q.get("pdf")]);
  if(!result.rows[0])return fail(404,"PDF не найден");
  return streamPdf(result.rows[0].pdf_path,selected+"-"+period+"-"+q.get("pdf")+".pdf");
 }
 if(q.get("attachment")){
  const result=await db.query("SELECT image_data FROM planner_attachments WHERE period_id=$1 AND student_id=$2 AND id=$3::bigint",[...params,q.get("attachment")]);
  const image=result.rows[0]?.image_data;
  const match=typeof image==="string"&&/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\r\n]+)$/i.exec(image);
  if(!match)return fail(404,"Изображение не найдено");
  return new Response(Buffer.from(match[2],"base64"),{headers:{"Content-Type":match[1],"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
 }
 const [entries,attachments,reviews,comments,submissions,access]=await Promise.all([
  db.query("SELECT planner_type,field_key,value,updated_at FROM planner_entries WHERE period_id=$1 AND student_id=$2 ORDER BY planner_type,field_key",params),
  db.query("SELECT id,planner_type,attachment_key,caption,updated_at,(image_data IS NOT NULL AND image_data<>'') AS has_image FROM planner_attachments WHERE period_id=$1 AND student_id=$2 ORDER BY planner_type,attachment_key",params),
  db.query("SELECT r.planner_type,r.page,r.status,r.comment,r.updated_at,COALESCE(s.login,'Тьютор') AS author FROM tutor_spread_reviews r LEFT JOIN planner_period_staff s ON s.staff_id=r.staff_id AND s.period_id=r.period_id WHERE r.period_id=$1 AND r.student_id=$2 ORDER BY r.planner_type,r.page,r.updated_at",params),
  db.query("SELECT c.comment,c.updated_at,COALESCE(s.login,'Тьютор') AS author FROM tutor_comments c LEFT JOIN planner_period_staff s ON s.staff_id=c.staff_id AND s.period_id=c.period_id WHERE c.period_id=$1 AND c.student_id=$2 ORDER BY c.updated_at",params),
  db.query("SELECT planner_type,status,submitted_at,pdf_path FROM planner_submissions WHERE period_id=$1 AND student_id=$2",params),
  db.query("SELECT allowed_pages FROM student_planner_access WHERE period_id=$1 AND student_id=$2",params)
 ]);
 return NextResponse.json({ok:true,student:membership,students:list.rows,entries:entries.rows,attachments:attachments.rows,reviews:reviews.rows,comments:comments.rows,
 submissions:submissions.rows.map(({pdf_path,...row})=>({...row,hasPdf:row.status==="submitted"&&pdfExists(pdf_path)})),allowedPages:access.rows[0]?.allowed_pages??null});
});
