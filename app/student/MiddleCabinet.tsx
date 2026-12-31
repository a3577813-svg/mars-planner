"use client";

import {useEffect,useMemo,useState} from "react";
import CabinetShell from "../components/cabinet/CabinetShell";
import {periodFetch} from "../lib/period-client";
import {writePlannerValue} from "../lib/planner-client";
import {middleHref,middleNav,middleStatuses,routeModel,localDay,type Assignment,type PlannerEntry,type PlannerAttachment,type RouteItem} from "../lib/middle-planner-map";
import "./middle-cabinet.css";

type Submission={status:"generating"|"submitted"|"error";submitted_at:string|null;pdf_path:string|null};
type CalendarEvent={id:string;title:string;start:string;end?:string;icon?:string};
type Data={
 student:string;entries:PlannerEntry[];attachments:PlannerAttachment[];allowed:number[];
 assignments:Assignment[];comment:string;events:CalendarEvent[];submission:Submission|null;
};
const options={credentials:"include",cache:"no-store"} as const;
async function get(url:string){
 const response=await periodFetch(url,options);
 const data=await response.json();
 if(!response.ok||!data?.ok)throw Error(data?.error||"Не удалось загрузить кабинет");
 return data;
}
function dateLabel(date:string){
 return new Date(date+"T00:00:00").toLocaleDateString("ru-RU",{day:"numeric",month:"long"});
}
function eventDate(event:CalendarEvent){return dateLabel(event.start)+(event.end&&event.end!==event.start?" — "+dateLabel(event.end):"")}
function statusLabel(item:RouteItem){
 return item.future?"Откроется "+dateLabel(item.assignment!.start):item.status==="done"?"Заполнено":item.status==="progress"?"В работе":"Не начато";
}
function remember(item:RouteItem){writePlannerValue("mars-book-current-page",String(item.n))}
function SpreadCard({item}:{item:RouteItem}){
 const content=<><div className="middle-card-number">{String(item.n).padStart(2,"0")}</div><h3>{item.title}</h3>
  <div className="middle-card-meta"><span>{item.future?"◷":item.status==="done"?"✓":item.status==="progress"?"●":"○"} {statusLabel(item)}</span>{!item.future&&<b aria-hidden="true">→</b>}</div></>;
 const className="middle-spread "+(item.future?"future":item.status);
 return item.future?<article className={className} data-spread={item.n} aria-disabled="true">{content}</article>:
  <a className={className} data-spread={item.n} href={middleHref(item.n)} onClick={()=>remember(item)}>{content}</a>;
}
function ShortLinks({items,empty}:{items:RouteItem[];empty:string}){
 const open=items.filter(item=>!item.future);
 return open.length?<div className="middle-short-links">{open.map(item=><a key={item.n} href={middleHref(item.n)} onClick={()=>remember(item)}><span>{String(item.n).padStart(2,"0")}</span><b>{item.title}</b><i aria-hidden="true">→</i></a>)}</div>:<p className="middle-muted">{empty}</p>;
}
function SectionHead({icon,title,children}:{icon:string;title:string;children?:React.ReactNode}){
 return <div className="middle-section-head"><h2><span aria-hidden="true">{icon}</span>{title}</h2>{children}</div>;
}

export default function MiddleCabinet({view}:{view:"home"|"planner"}){
 const[data,setData]=useState<Data|null>(null);
 const[error,setError]=useState("");
 const[reloading,setReloading]=useState(false);
 const[submitLoading,setSubmitLoading]=useState(false);
 const[submitError,setSubmitError]=useState("");
 const[showCalendar,setShowCalendar]=useState(false);
 useEffect(()=>{
  let active=true,request=0;
  async function load(){
   const seq=++request;
   setError("");
   try{
    const [planner,access,spread,comment,submission,calendar]=await Promise.all([
     get("/api/planner"),get("/api/student/access"),get("/api/spread-assignments?audience=middle"),
     get("/api/student/comment"),get("/api/planner/submit"),get("/api/calendar")
    ]);
    if(access.plannerType!=="middle"||planner.plannerType!=="middle")throw Error("Этот кабинет доступен ученикам 5–7 уровней.");
    if(!Array.isArray(access.allowedPages)||!Array.isArray(spread.assignments)||!Array.isArray(planner.entries))throw Error("Не удалось загрузить маршрут");
    if(active&&seq===request)setData({
     student:access.displayName||access.studentId||"Ученик",
     entries:planner.entries,attachments:Array.isArray(planner.attachments)?planner.attachments:[],
     allowed:access.allowedPages.map(Number).filter((n:number)=>Number.isInteger(n)&&n>=1&&n<=38),
     assignments:spread.assignments,comment:comment.comment||"",events:Array.isArray(calendar.events)?calendar.events:[],
     submission:submission.submission||null
    });
   }catch(e){if(active&&seq===request){setData(null);setError(e instanceof Error?e.message:"Не удалось загрузить кабинет");}}
   finally{if(active&&seq===request)setReloading(false)}
  }
  load();
  const refresh=()=>load();
  window.addEventListener("focus",refresh);
  return()=>{active=false;window.removeEventListener("focus",refresh)};
 },[]);
 useEffect(()=>{
  if(data?.submission?.status!=="generating")return;
  let active=true,busy=false;
  const timer=window.setInterval(async()=>{
   if(busy)return;
   busy=true;
   try{
    const result=await get("/api/planner/submit");
    if(active)setData(value=>value?{...value,submission:result.submission||null}:value);
   }catch(e){if(active)setSubmitError(e instanceof Error?e.message:"Не удалось обновить статус PDF");}
   finally{busy=false}
  },3000);
  return()=>{active=false;window.clearInterval(timer)};
 },[data?.submission?.status]);
 useEffect(()=>{
  if(!data||view!=="home")return;
  const anchor=location.hash.slice(1);
  if(!["projects","materials","calendar","comments","submit","planner"].includes(anchor))return;
  const frame=requestAnimationFrame(()=>document.getElementById(anchor)?.scrollIntoView({block:"start"}));
  return()=>cancelAnimationFrame(frame);
 },[data!==null,view]);
 const model=useMemo(()=>data?routeModel(data.allowed,data.assignments,middleStatuses(data.entries,data.attachments)):null,[data]);
 const loading=!data&&!error;
 const today=localDay();
 const upcoming=(data?.events||[]).filter(event=>(event.end||event.start)>=today).sort((a,b)=>a.start.localeCompare(b.start));
 const calendarEvents=showCalendar?[...(data?.events||[])].sort((a,b)=>a.start.localeCompare(b.start)):upcoming.slice(0,3);
 const submitPlanner=async()=>{
  if(submitLoading||!data||!model||!model.open.length)return;
  setSubmitLoading(true);setSubmitError("");
  try{
   const response=await periodFetch("/api/planner/submit",{method:"POST"});
   const result=await response.json();
   if(!response.ok||!result.ok)throw Error(result.error||"Не удалось завершить планёрку");
   setData(value=>value?{...value,submission:result.submission}:value);
  }catch(e){setSubmitError(e instanceof Error?e.message:"Ошибка завершения планёрки")}
  finally{setSubmitLoading(false)}
 };
 const current=model?.current;
 const previewStart=model?Math.max(0,Math.min((current?model.visible.findIndex(item=>item.n===current.n):0)-2,model.visible.length-6)):0;
 const preview=model?.visible.slice(previewStart,previewStart+6)||[];
 const submission=data?.submission;
 const activeHref=view==="planner"?"/student?view=planner":"/student";

 return <div className="middle-cabinet-layout"><CabinetShell roleLabel="Кабинет ученика" title={view==="planner"?"Моя планёрка":"Мой маршрут"} activeHref={activeHref} gradeLabel="5–7 уровни" brandHref="/student" nav={middleNav} studentName={data?.student||"Ученик"}>
 <div className="middle-dashboard" data-middle-view={view}>
 {error?<section className="middle-panel middle-state" role="alert"><h2>Не удалось загрузить кабинет</h2><p>{error}</p><button className="middle-primary" onClick={()=>{setReloading(true);location.reload()}} disabled={reloading}>Обновить страницу</button></section>:
 loading||!data||!model?<section className="middle-panel middle-state" role="status">Загружаем твою планёрку…</section>:
 view==="planner"?<>
  <div className="middle-page-heading"><div><h1>Моя планёрка</h1><p>Все доступные развороты твоего маршрута.</p></div><a href="/student">← На главную</a></div>
  <section className="middle-stats" aria-label="Прогресс планёрки">
   {[[model.open.length,"Доступно сейчас"],[model.done,"Заполнено"],[model.inProgress,"В работе"],[model.future,"Откроется позже"]].map(([value,label])=><div key={label} className="middle-panel"><strong>{value}</strong><span>{label}</span></div>)}
  </section>
  {current&&<section className="middle-next"><div><span>ТВОЙ СЛЕДУЮЩИЙ ШАГ</span><h2>{current.n}. {current.title}</h2></div><a href={middleHref(current.n)} onClick={()=>remember(current)}>Открыть разворот →</a></section>}
  <section className="middle-panel"><SectionHead icon="▣" title="Все развороты"><small>{model.visible.length} в маршруте</small></SectionHead>
   {model.visible.length?<div className="middle-grid all">{model.visible.map(item=><SpreadCard key={item.n} item={item}/>)}</div>:<p className="middle-empty">Пока развороты закрыты. Когда тьютор или администратор откроет их, они появятся здесь.</p>}
  </section>
 </>:<>
  <div className="middle-top">
   <section className="middle-hero">
    <img src="/cabinet-hero-final.png" alt="" className="middle-hero-image"/>
    <div className="middle-hero-content">
     <span className="middle-kicker">МОЙ МАРШРУТ</span>
     {current?<><h1>{current.n}. {current.title}</h1><p>{current.status==="progress"?"Продолжи с того места, где остановился.":current.status==="done"?"Доступные развороты заполнены. Можно вернуться к своим ответам.":"Готов к следующему шагу? Открой разворот и зафиксируй свои мысли."}</p><a className="middle-primary" href={middleHref(current.n)} onClick={()=>remember(current)}>{current.status==="progress"?"Продолжить разворот":"Открыть разворот"} <span aria-hidden="true">→</span></a></>:
     <><h1>Твоё путешествие продолжается!</h1><p>Новые развороты появятся здесь, как только они станут доступны.</p><a className="middle-primary" href="/student?view=planner">Моя планёрка <span aria-hidden="true">→</span></a></>}
    </div>
   </section>
   <section className="middle-panel middle-progress" aria-label="Твой прогресс">
    <h2>Твой прогресс</h2>
    <div className="middle-ring" style={{background:`conic-gradient(#7048d4 0 ${model.percent}%,#ece9f7 ${model.percent}% 100%)`}}><div><strong>{model.open.length?model.percent+"%":"—"}</strong><small>{model.open.length?model.done+" из "+model.open.length:"Нет открытых"}</small></div></div>
    <div className="middle-legend"><div><i className="green"/>Заполнено<b>{model.done}</b></div><div><i className="orange"/>В работе<b>{model.inProgress}</b></div><div><i className="gray"/>Не начато<b>{model.empty}</b></div></div>
    <small className="middle-muted">По доступным сейчас разворотам</small>
   </section>
  </div>
  <section className="middle-panel" id="planner">
   <SectionHead title="Моя планёрка" icon="▣"><a href="/student?view=planner">Все развороты →</a></SectionHead>
   {preview.length?<div className="middle-grid preview">{preview.map(item=><SpreadCard key={item.n} item={item}/>)}</div>:<p className="middle-empty">Пока нет открытых разворотов. Твой новый маршрут будет здесь.</p>}
  </section>
  <div className="middle-bottom">
   <section className="middle-panel" id="projects"><SectionHead title="Мои проекты" icon="◇"/><p className="middle-muted">Вернись к разделам, где собраны твои проектные идеи и планы.</p><ShortLinks items={model.open.filter(item=>[1,6,14,21,29,31].includes(item.n)).slice(0,3)} empty="Проектные развороты пока закрыты."/></section>
   <section className="middle-panel" id="materials"><SectionHead title="Мои материалы" icon="▱"/><p className="middle-material-count"><strong>{data.attachments.filter(item=>item.has_image).length}</strong> · Фото и рисунки в планёрке</p><ShortLinks items={model.visible.filter(item=>[28,30,36].includes(item.n))} empty="Развороты для заметок пока закрыты."/></section>
   <section className="middle-panel" id="calendar"><SectionHead title="Ближайшие события" icon="▣"/>
    {calendarEvents.length?<div className="middle-events">{calendarEvents.map((event,i)=><div key={event.id||i}><span>{event.icon||"📅"}</span><div><b>{event.title}</b><small>{eventDate(event)}{event.start<=today&&(event.end||event.start)>=today?" · Сейчас":""}</small></div></div>)}</div>:<p className="middle-muted">Пока нет запланированных событий.</p>}
    {!!data.events.length&&<button className="middle-text-button" type="button" onClick={()=>setShowCalendar(v=>!v)}>{showCalendar?"Свернуть календарь":"Весь календарь →"}</button>}
   </section>
  </div>
  <div className="middle-secondary">
   <section className="middle-panel" id="comments"><SectionHead title="Комментарий тьютора" icon="✦"/><div className="middle-feedback"><span>Т</span><div><b>Твой тьютор</b><p>{data.comment||"Пока нет новых комментариев. Когда тьютор оставит заметку, она появится здесь."}</p></div></div></section>
   <section className="middle-panel" id="submit"><SectionHead title="Итоговая сдача" icon="▤"/>
    <div className="middle-submission" aria-live="polite">
     {submission?.status==="generating"?<><h3>Формируем итоговый PDF…</h3><p>Статус обновится автоматически.</p></>:
     submission?.status==="submitted"?<><h3>Планёрка сдана ✓</h3><p>{submission.submitted_at?"Дата сдачи: "+new Date(submission.submitted_at).toLocaleString("ru-RU"):"Сдача зафиксирована"}</p><div className="middle-actions">{submission.pdf_path&&<a href="/api/planner/pdf" target="_blank" rel="noreferrer" className="middle-primary">Скачать PDF</a>}<button className="middle-secondary-button" onClick={submitPlanner} disabled={submitLoading||!model.open.length}>{submitLoading?"Обновляем…":"Обновить итоговый PDF"}</button></div></>:
     <><h3>{submission?.status==="error"?"Не удалось сформировать PDF":"Готов(а) завершить?"}</h3><p>{submission?.status==="error"?"Попробуй ещё раз. Если ошибка повторится, сообщи администратору.":model.open.length?"После завершения система сформирует итоговый PDF и отправит планёрку администратору.":"Сдача станет доступна, когда откроются развороты."}</p><button className="middle-primary" onClick={submitPlanner} disabled={submitLoading||!model.open.length}>{submitLoading?"Запускаем…":submission?.status==="error"?"Повторить":"Завершить планёрку"}</button></>}
     {submitError&&<p className="middle-error" role="alert">{submitError}</p>}
    </div>
   </section>
  </div>
 </>}
 </div>
 </CabinetShell></div>;
}
