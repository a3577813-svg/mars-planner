import {periodRoute} from "../../lib/period-server";
import {NextRequest,NextResponse} from "next/server";
import {db} from "../../lib/db";
import {getCurrentAdmin} from "../../lib/admin-session";

function validAudience(value:string){
  return value==="middle"||value==="senior";
}

async function handleGET(request:NextRequest){
  const {searchParams}=new URL(request.url);
  const audience=searchParams.get("audience")||"";

  if(!validAudience(audience)){
    return NextResponse.json(
      {ok:false,error:"invalid_request"},
      {status:400}
    );
  }

  const result=await db.query(
    `SELECT page_number,week,start_date,end_date,visible
     FROM spread_assignments
     WHERE period_id=mars_request_period() AND audience=$1
     ORDER BY page_number`,
    [audience]
  );

  return NextResponse.json({
    ok:true,
    assignments:result.rows.map(row=>({
      page:Number(row.page_number),
      week:row.week||"",
      start:row.start_date
        ? new Date(row.start_date).toISOString().slice(0,10)
        : "",
      end:row.end_date
        ? new Date(row.end_date).toISOString().slice(0,10)
        : "",
      visible:row.visible
    }))
  });
}

async function handlePUT(request:NextRequest){
  const admin=await getCurrentAdmin();

  if(!admin){
    return NextResponse.json(
      {ok:false,error:"unauthorized"},
      {status:401}
    );
  }

  const body=await request.json().catch(()=>null);
  const audience=body?.audience;
  const assignments=body?.assignments;

  if(!validAudience(audience)||!Array.isArray(assignments)){
    return NextResponse.json(
      {ok:false,error:"invalid_request"},
      {status:400}
    );
  }

  const client=db;

  try{

    const previousResult=await client.query(
      `SELECT page_number,visible
       FROM spread_assignments
       WHERE period_id=mars_request_period() AND audience=$1`,
      [audience]
    );

    const previousVisibility=new Map<number,boolean>(
      previousResult.rows.map(row=>[
        Number(row.page_number),
        row.visible!==false
      ])
    );

    const newlyOpenedPages:number[]=[];

    await client.query(
      `DELETE FROM spread_assignments
       WHERE period_id=mars_request_period() AND audience=$1`,
      [audience]
    );

    for(const item of assignments){
      const page=Number(item?.page);

      if(!Number.isInteger(page)||page<1){
        continue;
      }

      const visible=item.visible!==false;

      await client.query(
        `INSERT INTO spread_assignments
         (audience,page_number,week,start_date,end_date,visible,updated_at)
         VALUES($1,$2,$3,$4,$5,$6,NOW())`,
        [
          audience,
          page,
          typeof item.week==="string" ? item.week : "",
          item.start||null,
          item.end||null,
          visible
        ]
      );

      if(visible&&previousVisibility.get(page)!==true){
        newlyOpenedPages.push(page);
      }
    }

    const maxPage=audience==="senior"?45:38;

    for(const page of newlyOpenedPages){
      if(page>maxPage)continue;

      await client.query(
        `INSERT INTO student_planner_access
         (student_id,allowed_pages,updated_at)
         SELECT student_id,ARRAY[$2]::integer[],NOW()
         FROM users
         WHERE planner_type=$1
           AND is_active=TRUE
         ON CONFLICT (period_id,student_id)
         DO UPDATE SET
           allowed_pages=
             CASE
               WHEN $2=ANY(student_planner_access.allowed_pages)
                 THEN student_planner_access.allowed_pages
               ELSE array_append(student_planner_access.allowed_pages,$2)
             END,
           updated_at=NOW()`,
        [audience,page]
      );
    }
  }catch(error){
    console.error("spread-assignments PUT failed",error);

    return NextResponse.json(
      {ok:false,error:"save_failed"},
      {status:500}
    );
  }

  return NextResponse.json({ok:true});
}


export const GET=periodRoute("public",false,handleGET);

export const PUT=periodRoute("admin",true,handlePUT);

export const dynamic="force-dynamic";
