import {db,periodTransactions} from "./db";
import {currentPeriodId} from "./period-server";
import {pdfExists} from "./period-pdf";

export async function rolloverPreview(){
 const id=currentPeriodId();
 const period=(await db.query("SELECT id,start_year,semester FROM planner_periods WHERE id=$1",[id])).rows[0];
 const students=(await db.query(
  `SELECT u.student_id,u.display_name,u.planner_type,p.grade,s.status,s.pdf_path
   FROM users u LEFT JOIN planner_period_students p ON p.student_id=u.student_id AND p.period_id=$1
   LEFT JOIN planner_submissions s ON s.student_id=u.student_id AND s.planner_type=u.planner_type AND s.period_id=$1
   WHERE u.is_active ORDER BY u.planner_type,u.student_id`,[id])).rows;
 const generating=Number((await db.query("SELECT COUNT(*) FROM planner_submissions WHERE period_id=$1 AND status='generating'",[id])).rows[0].count);
 const first=period.semester===1;
 const year=Number(period.start_year)+(first?0:1),semester=first?2:1;
 return {period,next:{id:year+"-"+(year+1)+"-s"+semester,start_year:year,semester},generating,
  students:students.map(({pdf_path,...row})=>({...row,ready:row.status==="submitted"&&pdfExists(pdf_path)}))};
}
export async function rollover(expected:string,changes:unknown){
 const tx=periodTransactions.getStore();
 if(!tx)throw new Error("Missing rollover transaction");
 const preview=await rolloverPreview();
 if(preview.period.id!==expected||preview.generating||preview.students.some(s=>!s.ready))
  throw new Error("Сначала завершите формирование и проверьте PDF всех активных учеников.");
 const old=preview.period.id,next=preview.next.id;
 if(!Array.isArray(changes)||changes.length>preview.students.length)throw new Error("Некорректный список уровней");
 const seen=new Set<string>();
 const roster=new Map(preview.students.map(s=>[s.student_id,s]));
 const overrides=new Map<string,{planner_type:string;grade:number|null}>();
 for(const change of changes){
  const current=roster.get(change?.student_id);
  if(!current||seen.has(change.student_id)||!["middle","senior"].includes(change.planner_type)||
     change.grade!==null&&(!Number.isInteger(change.grade)||change.grade<5||change.grade>11||(change.grade<=7?"middle":"senior")!==change.planner_type))
   throw new Error("Некорректный уровень ученика");
  if(preview.next.semester===2&&change.planner_type!==current.planner_type)throw new Error("Уровни переходят между учебными годами, не полугодиями");
  seen.add(change.student_id);overrides.set(change.student_id,{planner_type:change.planner_type,grade:change.grade});
 }
 // Snapshot the enrollment and staff names at closing, without credentials.
 await db.query(`INSERT INTO planner_period_students(period_id,student_id,planner_type,display_name,is_active)
 SELECT $1,student_id,planner_type,display_name,is_active FROM users
 ON CONFLICT(period_id,student_id) DO UPDATE SET display_name=EXCLUDED.display_name,is_active=EXCLUDED.is_active`,[old]);
 await db.query(`INSERT INTO planner_period_staff(period_id,staff_id,login,role)
 SELECT $1,id,login,role FROM staff_users ON CONFLICT(period_id,staff_id) DO UPDATE SET login=EXCLUDED.login,role=EXCLUDED.role`,[old]);
 await db.query("INSERT INTO planner_periods(id,start_year,semester) VALUES($1,$2,$3)",[next,preview.next.start_year,preview.next.semester]);
 await db.query("UPDATE planner_periods SET archived_at=NOW() WHERE id=$1 AND archived_at IS NULL",[old]);
 await db.query("UPDATE planner_period_state SET active_period_id=$1 WHERE singleton",[next]);
 await db.query("SELECT set_config('mars.request_period',$1,true),set_config('mars.write_period',$1,true)",[next]);
 // User ID/password remain unchanged; only an explicitly selected next-year group can change.
 for(const [studentId,change] of Array.from(overrides.entries())){
  await db.query("UPDATE users SET planner_type=$1,updated_at=NOW() WHERE student_id=$2",[change.planner_type,studentId]);
 }
 await db.query(`INSERT INTO planner_period_students(period_id,student_id,planner_type,display_name,is_active,grade)
 SELECT $1,u.student_id,u.planner_type,u.display_name,u.is_active,CASE WHEN $3=2 THEN p.grade ELSE NULL END
 FROM users u LEFT JOIN planner_period_students p ON p.student_id=u.student_id AND p.period_id=$2`,[next,old,preview.next.semester]);
 for(const [studentId,change] of Array.from(overrides.entries()))await db.query("UPDATE planner_period_students SET grade=$1 WHERE period_id=$2 AND student_id=$3",[change.grade,next,studentId]);
 await db.query("INSERT INTO planner_period_staff(period_id,staff_id,login,role) SELECT $1,id,login,role FROM staff_users",[next]);
 await db.query(`INSERT INTO staff_student_assignments(staff_id,student_id,period_id)
 SELECT a.staff_id,a.student_id,$1 FROM staff_student_assignments a JOIN users u ON u.student_id=a.student_id JOIN staff_users s ON s.id=a.staff_id
 WHERE a.period_id=$2 AND u.is_active AND s.is_active`,[next,old]);
 await db.query(`INSERT INTO student_planner_access(student_id,allowed_pages,updated_at,period_id)
 SELECT student_id,ARRAY[]::integer[],NOW(),$1 FROM users`,[next]);
 await db.query(`INSERT INTO spread_assignments(audience,page_number,week,start_date,end_date,visible,updated_at,period_id)
 SELECT type,page,'',NULL,NULL,false,NOW(),$1 FROM (VALUES ('middle',38),('senior',45)) AS t(type,total) CROSS JOIN LATERAL generate_series(1,total) page`,[next]);
 await db.query(`INSERT INTO spread_text_overrides(audience,page_number,selector,text_value,updated_at,period_id)
 SELECT audience,page_number,selector,text_value,NOW(),$1 FROM spread_text_overrides WHERE period_id=$2`,[next,old]);
 // Same academic year: carry the calendar schedule, never old answers or reviews.
 if(preview.next.semester===2)await db.query(`INSERT INTO calendar_events(title,start_date,end_date,icon,sort_order,is_active,updated_at,period_id)
 SELECT title,start_date,end_date,icon,sort_order,is_active,NOW(),$1 FROM calendar_events WHERE period_id=$2`,[next,old]);
 return next;
}
