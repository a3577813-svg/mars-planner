import {periodRoute} from "../../../lib/period-server";

import {NextResponse} from "next/server";
import {db} from "../../../lib/db";
import {getCurrentStaff} from "../../../lib/staff-session";
import {getCurrentStudent} from "../../../lib/session";

async function handleGET(request:Request){
  try{
    const {searchParams}=new URL(request.url);
    const target=searchParams.get("student")?.trim();
    let student;
    if(target){
      const staff=await getCurrentStaff();
      if(!staff||!["teacher","methodist"].includes(staff.role))return NextResponse.json({ok:false,error:"Недостаточно прав"},{status:403});
      const result=await db.query(
        "SELECT u.student_id,u.planner_type FROM users u JOIN staff_student_assignments a ON a.student_id=u.student_id AND a.period_id=mars_request_period() WHERE a.staff_id=$1 AND u.student_id=$2 AND u.is_active",
        [staff.id,target]
      );
      student=result.rows[0];
    }else student=await getCurrentStudent();
    if(!student)return NextResponse.json({ok:false,error:"Нет доступа"},{status:403});
    const attachmentKey=searchParams.get("key")?.trim();

    if(!attachmentKey){
      return NextResponse.json(
        {ok:false,error:"Не указан ключ вложения"},
        {status:400}
      );
    }

    const result=await db.query(
      `SELECT attachment_key,image_data,caption,updated_at
       FROM planner_attachments
       WHERE period_id=mars_request_period() AND student_id=$1
         AND planner_type=$2
         AND attachment_key=$3
       LIMIT 1`,
      [student.student_id,student.planner_type,attachmentKey]
    );

    return NextResponse.json({
      ok:true,
      attachment:result.rows[0]||null
    });
  }catch(error){
    console.error("Planner attachment GET error:",error);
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

    const {attachmentKey,imageData,caption}=await request.json();

    if(
      typeof attachmentKey!=="string"||
      typeof imageData!=="string"||
      typeof caption!=="string"||
      !attachmentKey.trim()
    ){
      return NextResponse.json(
        {ok:false,error:"Некорректные данные"},
        {status:400}
      );
    }

    if(
      imageData &&
      !/^data:image\/(jpeg|png|webp);base64,/i.test(imageData)
    ){
      return NextResponse.json(
        {ok:false,error:"Недопустимый формат изображения"},
        {status:400}
      );
    }

 const MAX_IMAGE_DATA_LENGTH=8000000;
 if(imageData.length>MAX_IMAGE_DATA_LENGTH){
 return NextResponse.json(
 {ok:false,error:"Изображение слишком большое"},
 {status:413}
 );
 }

    await db.query(
      `INSERT INTO planner_attachments
       (student_id,planner_type,attachment_key,image_data,caption,updated_at)
       VALUES ($1,$2,$3,$4,$5,NOW())
       ON CONFLICT (period_id,student_id,planner_type,attachment_key)
       DO UPDATE SET
         image_data=EXCLUDED.image_data,
         caption=EXCLUDED.caption,
         updated_at=NOW()`,
      [
        student.student_id,
        student.planner_type,
        attachmentKey.trim(),
        imageData,
        caption
      ]
    );

    return NextResponse.json({ok:true});
  }catch(error){
    console.error("Planner attachment PUT error:",error);
    return NextResponse.json(
      {ok:false,error:"Ошибка сервера"},
      {status:500}
    );
  }
}

export const GET=periodRoute("mixed",false,handleGET);

export const PUT=periodRoute("student",true,handlePUT);

export const dynamic="force-dynamic";
