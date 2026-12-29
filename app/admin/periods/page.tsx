"use client";
import {useEffect,useState} from "react";
import {periodFetch,periodLabel} from "../../lib/period-client";
type Student={student_id:string;display_name:string|null;planner_type:"middle"|"senior";grade:number|null;ready:boolean};
type Preview={enabled:boolean;period:{id:string;start_year:number;semester:number};next:{id:string;start_year:number;semester:number};generating:number;students:Student[]};
export default function PeriodsPage(){
 const[data,setData]=useState<Preview|null>(null),[error,setError]=useState(""),[confirm,setConfirm]=useState(""),[working,setWorking]=useState(false);
 const[levels,setLevels]=useState<Record<string,{planner_type:string;grade:number|null}>>({});
 useEffect(()=>{periodFetch("/api/admin/periods").then(r=>r.json()).then(d=>{if(!d.ok)throw Error(d.error);setData(d)}).catch(e=>setError(String(e.message)))},[]);
 const submit=async()=>{
  if(!data||working)return;setWorking(true);setError("");
  try{
   const r=await periodFetch("/api/admin/periods",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({expected:data.period.id,confirm,changes:Object.entries(levels).map(([student_id,v])=>({student_id,...v}))})});
   const d=await r.json();if(!r.ok||!d.ok)throw Error(d.error||"Ошибка переключения");
   location.assign("/admin");
  }catch(e){setError(e instanceof Error?e.message:"Ошибка");setWorking(false)}
 };
 const ready=data?.students.filter(s=>s.ready).length??0;
 return <main className="periodAdmin"><a href="/admin">← Администрирование</a><h1>Учебные периоды</h1>
 {error&&<p role="alert" style={{color:"#a12d27"}}>{error}</p>}
 {!data?<p>Загружаем состояние…</p>:<>
 <section><h2>Текущий период — {periodLabel(data.period)}</h2><p>PDF проверены: <b>{ready} из {data.students.length}</b>. В процессе генерации: {data.generating}.</p>
 {ready!==data.students.length&&<details><summary>Ученики без готового PDF</summary><ul>{data.students.filter(s=>!s.ready).map(s=><li key={s.student_id}>{s.display_name||s.student_id}</li>)}</ul></details>}</section>
 <section><h2>Следующий период — {periodLabel(data.next)}</h2><p>Ответы, фотографии, рисунки, оценки, комментарии и PDF останутся в архиве. Логины и назначения сохраняются. Новые развороты пустые и закрыты; тексты заданий наследуются.</p>
 {data.next.semester===1&&<details><summary>Уровни на новый учебный год (по умолчанию остаются прежними)</summary>
 <p>Если точный класс известен, укажите его. Автоматического перевода без подтверждения нет.</p>
 {data.students.map(s=>{const v=levels[s.student_id]??{planner_type:s.planner_type,grade:null};return <div key={s.student_id} style={{display:"flex",gap:12,alignItems:"center",margin:"8px 0"}}><span style={{flex:1}}>{s.display_name||s.student_id}</span><select value={v.planner_type} onChange={e=>setLevels({...levels,[s.student_id]:{planner_type:e.target.value,grade:null}})}><option value="middle">5–7</option><option value="senior">8–11</option></select><select value={v.grade??""} onChange={e=>setLevels({...levels,[s.student_id]:{...v,grade:e.target.value?Number(e.target.value):null}})}><option value="">Не указан</option>{(v.planner_type==="middle"?[5,6,7]:[8,9,10,11]).map(g=><option key={g} value={g}>{g}</option>)}</select></div>})}</details>}
 <p>Перед переключением необходима новая резервная копия базы и PDF. Закройте старые вкладки и убедитесь, что никто не редактирует планёрку.</p>
 {!data.enabled?<p><b>Переключение заблокировано.</b> Включается только после отдельного разрешения и проверки тестовой базы.</p>:<><label>Для подтверждения напишите АРХИВИРОВАТЬ<input value={confirm} onChange={e=>setConfirm(e.target.value)}/></label>
 <button disabled={working||confirm!=="АРХИВИРОВАТЬ"||ready!==data.students.length||!!data.generating} onClick={submit}>{working?"Переключаем…":"Архивировать и открыть следующий период"}</button></>}
 </section></>}
 <style jsx>{`.periodAdmin{max-width:900px;margin:30px auto;padding:24px;color:#29214f;font-family:Arial}.periodAdmin section{padding:22px;border:1px solid #e1d9f3;border-radius:16px;margin:18px 0;background:#fff}.periodAdmin h1{font-size:30px}.periodAdmin h2{font-size:21px}.periodAdmin input,.periodAdmin select{padding:9px;border:1px solid #c7b9e8;border-radius:8px}.periodAdmin input{display:block;margin:10px 0;width:100%}.periodAdmin button{background:#6133b9;color:#fff;padding:14px 18px;border:0;border-radius:10px;font-weight:bold}.periodAdmin button:disabled{opacity:.5}`}</style>
 </main>
}
