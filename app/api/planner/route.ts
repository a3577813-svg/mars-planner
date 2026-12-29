import {periodRoute} from "../../lib/period-server";
import {NextResponse} from "next/server";
import {db} from "../../lib/db";
import {getCurrentStudent} from "../../lib/session";

async function handleGET(){
  try{
    const student=await getCurrentStudent();

    if(!student){
      return NextResponse.json(
        {ok:false,error:"Необходима авторизация"},
        {status:401}
      );
    }

    const result=await db.query(
      `SELECT field_key,value,updated_at
       FROM planner_entries
       WHERE period_id=mars_request_period() AND student_id=$1 AND planner_type=$2
       ORDER BY field_key`,
      [student.student_id,student.planner_type]
    );

    const attachments=await db.query(
      "SELECT attachment_key,caption,(image_data IS NOT NULL AND image_data<>'') AS has_image FROM planner_attachments WHERE period_id=mars_request_period() AND student_id=$1 AND planner_type=$2",
      [student.student_id,student.planner_type]
    );
    return NextResponse.json({
      ok:true,
      studentId:student.student_id,
      plannerType:student.planner_type,
      entries:result.rows,attachments:attachments.rows
    });
  }catch(error){
    console.error("Planner GET error:",error);
    return NextResponse.json(
      {ok:false,error:"Ошибка сервера"},
      {status:500}
    );
  }
}

async function handlePUT(request:Request){
  try{
    const student=await getCurrentStudent();

    if(!student){
      return NextResponse.json(
        {ok:false,error:"Необходима авторизация"},
        {status:401}
      );
    }

    const {fieldKey,value}=await request.json();

    if(typeof fieldKey!=="string"||typeof value!=="string"||!fieldKey){
      return NextResponse.json(
        {ok:false,error:"Некорректные данные"},
        {status:400}
      );
    }

    await db.query(
      `INSERT INTO planner_entries
       (student_id,planner_type,field_key,value,updated_at)
       VALUES ($1,$2,$3,$4,NOW())
       ON CONFLICT (period_id,student_id,planner_type,field_key)
       DO UPDATE SET
         value=EXCLUDED.value,
         updated_at=NOW()`,
      [student.student_id,student.planner_type,fieldKey,value]
    );

    return NextResponse.json({ok:true});
  }catch(error){
    console.error("Planner PUT error:",error);
    return NextResponse.json(
      {ok:false,error:"Ошибка сервера"},
      {status:500}
    );
  }
}

export const GET=periodRoute("student",false,handleGET);

export const PUT=periodRoute("student",true,handlePUT);

export const dynamic="force-dynamic";
