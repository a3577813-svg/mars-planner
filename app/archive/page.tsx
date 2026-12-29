"use client";
import {useEffect,useState} from "react";
import {periodFetch,periodLabel} from "../lib/period-client";
import {plannerFieldLabels} from "../lib/planner-field-labels";
type Period={id:string;start_year:number;semester:number;students:number};
type Student={student_id:string;display_name:string|null;planner_type:string;grade:number|null;is_active:boolean};
type Entry={planner_type:string;field_key:string;value:string;updated_at:string};
type Attachment={id:string;planner_type:string;attachment_key:string;caption:string;has_image:boolean};
type Review={planner_type:string;page:number;status:string;comment:string;author:string;updated_at:string};
type Detail={student:Student;students:Student[];entries:Entry[];attachments:Attachment[];reviews:Review[];comments:{comment:string;author:string;updated_at:string}[];submissions:{planner_type:string;status:string;submitted_at:string;hasPdf:boolean}[];allowedPages:number[]|null};
const label=(s:Student)=>s.display_name?s.display_name+" ("+s.student_id+")":s.student_id;
const levels=(type:string)=>type==="middle"?"5–7":"8–11";
const statusLabels:Record<string,string>={great:"Отлично",revise:"Доработать",talk:"Обсудить"};
function fieldLabel(key:string){return plannerFieldLabels[key.replace(/^mars-(?:book-|senior-shared-|senior-)/,"")]||key}
export default function ArchivePage(){
 const[role,setRole]=useState("student"),[periods,setPeriods]=useState<Period[]>([]),[period,setPeriod]=useState(""),[students,setStudents]=useState<Student[]>([]),[student,setStudent]=useState(""),[detail,setDetail]=useState<Detail|null>(null),[error,setError]=useState(""),[loading,setLoading]=useState(true);
 const [back,setBack]=useState("/student");
 const url=(p:string,s?:string,more?:Record<string,string>)=>"/api/archive?"+new URLSearchParams({role,period:p,...(s?{student:s}:{}),...more}).toString();
 useEffect(()=>{
  let active=true;const r=new URLSearchParams(location.search).get("role")||"student";setRole(r);
  const local=localStorage.getItem("mars-active-account");
  setBack(r==="admin"?"/admin":r==="staff"?(local==="methodist"?"/methodist":"/teacher"):local==="student8"?"/senior/cabinet-preview":"/student");
  periodFetch("/api/archive?role="+encodeURIComponent(r)).then(x=>x.json()).then(d=>{
   if(!active)return;if(!d.ok)throw Error(d.error);setPeriods(d.periods);setPeriod(d.periods[0]?.id||"");
  }).catch(e=>{if(active)setError(e.message)}).finally(()=>{if(active)setLoading(false)});
  return()=>{active=false};
 },[]);
 useEffect(()=>{
  if(!period)return;let active=true;setLoading(true);setError("");setDetail(null);setStudents([]);setStudent("");
  periodFetch(url(period)).then(r=>r.json()).then(d=>{
   if(!active)return;if(!d.ok)throw Error(d.error);
   setStudents(d.students??[]);
   if(d.student){setDetail(d);setStudent(d.student.student_id)}
   else if(d.students?.length)setStudent(d.students[0].student_id)
  }).catch(e=>{if(active)setError(e.message)}).finally(()=>{if(active)setLoading(false)});
  return()=>{active=false};
 },[period,role]);
 useEffect(()=>{
  if(!period||!student||role==="student")return;
  let active=true;setLoading(true);setDetail(null);setError("");
  periodFetch(url(period,student)).then(r=>r.json()).then(d=>{if(active){if(!d.ok)throw Error(d.error);setDetail(d)}}).catch(e=>{if(active)setError(e.message)}).finally(()=>{if(active)setLoading(false)});
  return()=>{active=false};
 },[period,student,role]);
 return <main className="archive"><a href={back}>← В текущую планёрку</a><h1>Архив планёрок</h1><p>Завершённые учебные периоды доступны только для просмотра.</p>
 {error&&<p role="alert" style={{color:"#aa3028"}}>{error}</p>}
 <div className="filters"><label>Учебный год и полугодие<select value={period} onChange={e=>setPeriod(e.target.value)}><option value="">Выберите период</option>{periods.map(p=><option key={p.id} value={p.id}>{periodLabel(p)}</option>)}</select></label>
 {role!=="student"&&<label>Ученик<select value={student} onChange={e=>{setDetail(null);setStudent(e.target.value)}}><option value="">Выберите ученика</option>{students.map(s=><option key={s.student_id} value={s.student_id}>{label(s)} · {levels(s.planner_type)}</option>)}</select></label>}</div>
 {loading?<p>Загружаем архив…</p>:!periods.length?<p>Пока нет завершённых периодов.</p>:null}
 {detail&&<><section><h2>{label(detail.student)}</h2><p>{levels(detail.student.planner_type)} уровень{detail.student.grade?" · "+detail.student.grade+" класс":""}</p>
 {detail.submissions.map(s=><p key={s.planner_type}>{s.hasPdf?<a className="pdf" href={url(period,student,{pdf:s.planner_type})} target="_blank" rel="noreferrer">Открыть итоговый PDF ({levels(s.planner_type)})</a>:"Итоговый PDF недоступен"} <small>{new Date(s.submitted_at).toLocaleDateString("ru-RU")}</small></p>)}
 <details><summary>Доступные ученику развороты</summary><p>{detail.allowedPages===null?"Без индивидуального ограничения":detail.allowedPages.join(", ")||"Не назначены"}</p></details></section>
 <section><h2>Ответы ({detail.entries.filter(e=>e.value.trim()).length})</h2>{["middle","senior"].map(type=>{
  const rows=detail.entries.filter(e=>e.planner_type===type&&e.value.trim());
  const groups=new Map<string,Entry[]>();
  for(const entry of rows){let page=entry.field_key.match(/(?:^|-)p(\d+)-/)?.[1]||"Другие поля";if(type==="senior"&&entry.field_key.startsWith("mars-senior-shared-")&&["37","38"].includes(page))page=String(Number(page)+7);groups.set(page,[...(groups.get(page)||[]),entry])}
  return rows.length?<div key={type}><h3>{levels(type)}</h3>{Array.from(groups.entries()).sort((a,b)=>(Number(a[0])||999)-(Number(b[0])||999)).map(([page,entries])=><details key={page}><summary>{page==="Другие поля"?page:"Разворот "+page} · {entries.length}</summary>{entries.map(e=><div key={e.field_key} className="answer"><b>{fieldLabel(e.field_key)}</b><p>{e.value.split("||").join("\n")}</p></div>)}</details>)}</div>:null
 })}</section>
 <section><h2>Фото и рисунки ({detail.attachments.length})</h2><div className="photos">{detail.attachments.map(a=><figure key={a.id}>{a.has_image&&<img loading="lazy" src={url(period,student,{attachment:String(a.id)})} alt={a.caption||"Вложение"}/>}<figcaption>{a.caption||a.attachment_key} · {levels(a.planner_type)}</figcaption></figure>)}</div></section>
 <section><h2>Комментарии и оценки тьюторов</h2>{detail.comments.map((c,i)=><div className="answer" key={i}><b>{c.author}</b><p>{c.comment}</p></div>)}{detail.reviews.map((r,i)=><div className="answer" key={i}><b>Разворот {r.page} · {levels(r.planner_type)} · {statusLabels[r.status]||r.status} · {r.author}</b><p>{r.comment}</p></div>)}{!detail.comments.length&&!detail.reviews.length&&<p>Комментариев нет.</p>}</section></>}
 <style jsx>{`.archive{max-width:1000px;margin:32px auto;padding:24px;color:#29214f;font-family:Arial,sans-serif}.archive h1{font-size:34px}.filters{display:flex;flex-wrap:wrap;gap:14px}.filters label{flex:1;min-width:220px;display:grid;gap:7px}.filters select{padding:10px;border:1px solid #d5c7e9;border-radius:9px;background:#fff}.archive section{background:#fff;border:1px solid #e7e0f3;border-radius:16px;margin:16px 0;padding:20px}.archive details{background:#f8f6fc;border:1px solid #e8e1f3;border-radius:10px;margin:9px 0;padding:12px}.archive summary{cursor:pointer;font-weight:bold}.answer{border-bottom:1px solid #e6deef;padding:12px 0}.answer p{white-space:pre-wrap;overflow-wrap:anywhere;margin:8px 0 0}.photos{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:16px}.photos figure{margin:0}.photos img{width:100%;height:auto;max-height:350px;object-fit:contain}.photos figcaption{font-size:12px;overflow-wrap:anywhere}.pdf{display:inline-block;background:#6133b9;color:white;padding:10px 16px;border-radius:10px;text-decoration:none}`}</style>
 </main>
}
