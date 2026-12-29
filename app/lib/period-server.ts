import {NextResponse} from "next/server";
import {pool,db,periodTransactions,type PeriodTransaction} from "./db";
import {getCurrentStudent} from "./session";
import {getCurrentStaff} from "./staff-session";
import {getCurrentAdmin} from "./admin-session";

export type ActorKind="student"|"staff"|"admin";
export async function activePeriod(){
  const result=await db.query("SELECT p.id,p.start_year,p.semester,p.archived_at FROM planner_periods p JOIN planner_period_state s ON s.active_period_id=p.id WHERE s.singleton");
  if(!result.rows[0])throw new Error("Planner period not initialized");
  return result.rows[0] as {id:string;start_year:number;semester:number;archived_at:string|null};
}
export function actorKey(kind:ActorKind,actor:{id:string|number;planner_type?:string;role?:string}){
  return kind+":"+actor.id+(kind==="student"?":"+actor.planner_type:kind==="staff"?":"+actor.role:"");
}
export async function actorFor(kind:ActorKind){
  const actor=kind==="student"?await getCurrentStudent():kind==="staff"?await getCurrentStaff():await getCurrentAdmin();
  return actor?actorKey(kind,actor):null;
}
export async function documentContext(){
  const [period,student,staff,admin]=await Promise.all([activePeriod(),actorFor("student"),actorFor("staff"),actorFor("admin")]);
  return {period,actors:{student,staff,admin}};
}
export function currentPeriodId(){
  const tx=periodTransactions.getStore();
  if(!tx||tx.closed)throw new Error("Missing period transaction");
  return tx.periodId;
}
export function afterPeriodCommit(job:()=>void){
  const tx=periodTransactions.getStore();
  if(!tx||tx.closed)throw new Error("Missing period transaction");
  tx.afterCommit.push(job);
}
function fail(error:string,status:number){
  return NextResponse.json({ok:false,error},{status,headers:{"Cache-Control":"no-store"}});
}
const changed="Учебный период или аккаунт изменился. Обновите страницу. Несохранённые данные не перенесены в новый период.";

async function transaction<T>(exclusive:boolean,run:(tx:PeriodTransaction)=>Promise<{value:T;commit:boolean}>,write:boolean,expected?:string){
  const client=await pool.connect();
  let tx:PeriodTransaction|undefined;
  try{
    await client.query("BEGIN");
    const result=await client.query("SELECT active_period_id FROM planner_period_state WHERE singleton FOR "+(exclusive?"UPDATE":"SHARE"));
    const periodId=result.rows[0]?.active_period_id as string|undefined;
    if(!periodId)throw new Error("Planner period not initialized");
    if(expected&&expected!==periodId)throw new Error("PDF period no longer active");
    await client.query("SELECT set_config('mars.request_period',$1,true),set_config('mars.write_period',$2,true)",[periodId,write?periodId:""]);
    tx={client,periodId,afterCommit:[],closed:false};
    const outcome=await periodTransactions.run(tx,()=>run(tx!));
    await client.query(outcome.commit?"COMMIT":"ROLLBACK");
    tx.closed=true;
    if(outcome.commit)for(const job of tx.afterCommit)periodTransactions.exit(()=>{
      // This callback runs after COMMIT, without the request connection.
      try{job()}catch(error){console.error("Period post-commit job failed",error)}
    });
    return outcome.value;
  }catch(error){
    await client.query("ROLLBACK").catch(()=>{});
    throw error;
  }finally{
    if(tx)tx.closed=true;
    client.release();
  }
}

export function periodRoute<R extends Request>(kind:ActorKind|"public"|"mixed",write:boolean,handler:(request:R)=>Promise<Response>,exclusive=false){
  return async(request:R)=>{
    try{
      return await transaction(exclusive,async tx=>{
        const supplied=request.headers.get("x-mars-period");
        if((write||supplied!==null)&&supplied!==tx.periodId)return {value:fail(changed,409),commit:false};
        if(kind!=="public"&&kind!=="mixed"){
          const key=await actorFor(kind);
          if(!key)return {value:fail("Необходима авторизация",401),commit:false};
          const actor=request.headers.get("x-mars-actor");
          if((write||actor!==null)&&actor!==key)return {value:fail(changed,409),commit:false};
        }else if(kind==="mixed"&&request.headers.has("x-mars-actor")){
          const actor=request.headers.get("x-mars-actor");
          const actorKind=actor?.split(":")[0] as ActorKind;
          if(!["student","staff","admin"].includes(actorKind)||await actorFor(actorKind)!==actor)return {value:fail(changed,409),commit:false};
        }
        const value=await handler(request);
        value.headers.set("Cache-Control","no-store");
        return {value,commit:value.status<400};
      },write);
    }catch(error){
      console.error("Period route error",error);
      return fail("Ошибка учебного периода",500);
    }
  };
}
export async function periodJob<T>(periodId:string,run:()=>Promise<T>,write=false){
  return transaction(false,async()=>({value:await run(),commit:true}),write,periodId);
}
