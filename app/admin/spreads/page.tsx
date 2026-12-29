"use client";
import {periodFetch} from "../../lib/period-client";

import Link from "next/link";
import {useEffect,useMemo,useState} from "react";

type Audience="middle"|"senior";
type Assignment={week:string;start:string;end:string;visible:boolean};
type AssignmentStore=Record<string,Assignment>;

const middleTitles=["Моя экспедиция к идее","Сканирование локации","Моё состояние и впечатления","Путевой лист экспедиции: Никола-Ленивец","Рефлексия экспедиции «Никола-Ленивец»","Штаб-квартира проекта","Карта знаний и дефицитов","От Ленивца до Абхазии","План действий в поезде","План пилотирования на МАРСфесте","Разбор полётов. Абхазия","Самые яркие открытия Абхазии","Финальный план: МАРСфест завтра","Проект в работе","От МАРСфеста до Partners Day","Моя экспедиция после Partners Day","Лист договорённостей с Partners Day","Командная динамика и открытия","Экспедиционный отчёт: от идеи к презентации","Сканирование локации после Partners Day","Моя проектная вселенная","Моё видео и цитата: выбор и смысл","Моя позиция и личная история","Сценарий трёхминутного видео","Моя точка силы","Моя точка роста","Моя минута силы","Мои заметки и расчёты","Проекты, которые зажигают меня","Где про мой проект говорили?","Дорожная карта миссии","Карта экспертов и партнёров","Блок рисков и барьеров","Лист договорённостей с Partners Day","Бюджет миссии и ресурсы","Свободное пространство: заметки и расчёты","Моё путешествие в Великий Новгород","Игра «Уездный город N»: образ и стратегия"];
const seniorTitles=[...middleTitles.slice(0,28),"Мои проекты: карта влияния","Реализация и эффект","Мотивационное письмо: конструктор","Компетенции и доказательства","Motivational Letter Guide","Competencies and Evidence","Cover Letter","Cover Letter in English","1,5 минуты авторства","Самопрезентация: трудность и вывод","My 90-Second Story","Анализ цитаты и личная позиция","Личная история как доказательство позиции","My Quote. My Voice","My Quote. My 3-Minute Video","Моё путешествие в Великий Новгород","Игра «Уездный город N»"];

function hrefFor(page:number,audience:Audience){
 const senior=audience==="senior";
 if(senior&&page>=29&&page<=43){if(page<=31)return`/senior/unique?page=${page}&mode=admin-edit`;if(page<=34)return`/senior/unique2?page=${page}&mode=admin-edit`;if(page<=37)return`/senior/unique3?page=${page}&mode=admin-edit`;if(page<=40)return`/senior/unique4?page=${page}&mode=admin-edit`;return`/senior/unique5?page=${page}&mode=admin-edit`}
 const source=senior&&page===44?37:isSeniorPage(page,senior)?38:page;
 const base=source<=12?"/book":source<=15?"/book-next":source<=18?"/book-next2":source<=21?"/book-next3":source<=24?"/book-next4":source<=27?"/book-next5":source<=30?"/book-next6":source<=33?"/book-next7":source<=36?"/book-next8":"/book-next9";
 return`${base}?page=${source}&mode=admin-edit${senior?"&senior=1":""}`;
}
function isSeniorPage(page:number,senior:boolean){return senior&&page===45}
function emptyAssignment():Assignment{return{week:"",start:"",end:"",visible:false}}

export default function AdminSpreadsPage(){
 const[audience,setAudience]=useState<Audience>("middle"),[store,setStore]=useState<AssignmentStore>({}),[saved,setSaved]=useState(false),[query,setQuery]=useState("");
 const [loaded,setLoaded]=useState<Audience|null>(null);
 useEffect(()=>{
  let cancelled=false;
  setLoaded(null);
  periodFetch(`/api/spread-assignments?audience=${audience}`)
   .then(r=>r.json())
   .then(data=>{
    if(cancelled||!data?.ok||!Array.isArray(data.assignments))return;
    const next:AssignmentStore={};
    for(const item of data.assignments){
     next[`${audience}:${item.page}`]={
      week:item.week||"",
      start:item.start||"",
      end:item.end||"",
      visible:item.visible!==false
     };
    }
    setStore(current=>{
     const kept=Object.fromEntries(
      Object.entries(current).filter(([k])=>!k.startsWith(`${audience}:`))
     );
     return {...kept,...next};
    });
    setLoaded(audience);
   })
   .catch(()=>{if(!cancelled)alert("Не удалось загрузить развороты");});
  return()=>{cancelled=true};
 },[audience]); const titles=audience==="middle"?middleTitles:seniorTitles;
 const key=(n:number)=>`${audience}:${n}`;
 const update=(n:number,patch:Partial<Assignment>)=>setStore(current=>{
   const id=key(n),old=current[id]??emptyAssignment();
   const next:Assignment={
    week:patch.week??old.week,
    start:patch.start??old.start,
    end:patch.end??old.end,
    visible:patch.visible??old.visible
   };
   return {...current,[id]:next};
 });
 const save=async()=>{
  if(loaded!==audience){alert("Сначала загрузите назначения.");return;}
  const assignments=titles.map((_,i)=>{
   const page=i+1;
   const a=store[key(page)]??emptyAssignment();
   return{page,...a};
  });

  try{
   const response=await periodFetch("/api/spread-assignments",{
    method:"PUT",
    headers:{"Content-Type":"application/json"},
    body:JSON.stringify({audience,assignments})
   });
   const data=await response.json();
   if(!response.ok||!data?.ok)throw new Error("save_failed");
   setSaved(true);
   setTimeout(()=>setSaved(false),1000);
  }catch{
   alert("Ошибка сохранения назначений");
  }
 }; const visibleItems=useMemo(()=>titles.map((title,i)=>({n:i+1,title})).filter(x=>x.title.toLowerCase().includes(query.toLowerCase())||String(x.n).includes(query)),[titles,query]);
 return <main className="spreadAdmin"><header><div className="brand"><img src="/mars-logo.svg" alt="МАРС"/><div><b>ПРОЕКТИРУЕМ БУДУЩЕЕ</b><span>Назначение разворотов</span></div></div><div className="identity"><Link href="/admin">← Администратор</Link><Link href="/">Выйти</Link></div></header><section className="wrap"><div className="hero"><div><p>УПРАВЛЕНИЕ ПЛАНЁРКОЙ</p><h1>Развороты по неделям</h1><span>Назначай конкретный разворот на конкретную неделю и открывай сам разворот для редактирования текста.</span></div><button disabled={loaded!==audience} onClick={save}>{saved?"Сохранено ✓":"Сохранить назначения"}</button></div><div className="toolbar"><div><button className={audience==="middle"?"active":""} onClick={()=>setAudience("middle")}>5–7 уровни</button><button className={audience==="senior"?"active":""} onClick={()=>setAudience("senior")}>8–11 уровни</button></div><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Найти разворот"/></div><section className="list"><div className="head"><span>Разворот</span><span>Неделя</span><span>Период</span><span>Доступ</span><span></span></div>{visibleItems.map(item=>{const a=store[key(item.n)]??emptyAssignment();return <article key={item.n}><div className="name"><b>{String(item.n).padStart(2,"0")}</b><span>{item.title}</span></div><input value={a.week} onChange={e=>update(item.n,{week:e.target.value})} placeholder="Напр. 7–11 сентября"/><div className="dates"><input type="date" value={a.start} onChange={e=>update(item.n,{start:e.target.value})}/><input type="date" value={a.end} onChange={e=>update(item.n,{end:e.target.value})}/></div><label className="toggle"><input type="checkbox" checked={a.visible} onChange={e=>update(item.n,{visible:e.target.checked})}/><span></span><b>{a.visible?"Открыт":"Скрыт"}</b></label><a href={hrefFor(item.n,audience)}>Редактировать текст →</a></article>})}</section><p className="note">Назначения и правки текста сохраняются в общей базе и действуют для всех учеников.</p></section><style jsx global>{`*{box-sizing:border-box}body{margin:0;font-family:Inter,Arial,sans-serif;background:#f7f5fa;color:#33263f}.spreadAdmin{min-height:100vh;background:#f7f5fa}.spreadAdmin header{height:78px;padding:0 34px;display:flex;align-items:center;justify-content:space-between;background:#ffffffdf;border-bottom:1px solid #e9e1ef}.brand{display:flex;align-items:center;gap:14px}.brand img{width:80px}.brand div{display:grid}.brand b{font-size:10px;letter-spacing:.14em;color:#ff5c3b}.brand span{font-weight:800;color:#5530a4}.identity{display:flex;gap:9px}.identity a{padding:9px 12px;border-radius:12px;background:#eee7f8;color:#5b2aac;text-decoration:none;font-weight:800}.wrap{max-width:1320px;margin:auto;padding:38px 28px 70px}.hero{display:flex;justify-content:space-between;gap:24px;align-items:center;padding:32px 36px;border:1px solid #e8e0ef;border-radius:28px;background:linear-gradient(135deg,#fff,#faf7ff 60%,#fff1ea)}.hero p{margin:0 0 7px;font-size:10px;letter-spacing:.14em;font-weight:900;color:#7650ad}.hero h1{margin:0 0 8px;font-size:44px;color:#3b2255}.hero span{color:#756a7d}.hero button{border:0;border-radius:13px;padding:13px 16px;background:#5e2abb;color:#fff;font-weight:900}.toolbar{display:flex;justify-content:space-between;gap:12px;margin:20px 0}.toolbar>div{display:flex;gap:7px}.toolbar button,.toolbar input{border:1px solid #ddd3e6;border-radius:11px;padding:10px 13px;background:#fff}.toolbar button.active{background:#5e2abb;color:#fff}.list{overflow:hidden;border:1px solid #e8e0ef;border-radius:23px;background:#fff}.head,.list article{display:grid;grid-template-columns:1.5fr 1fr 1.2fr .7fr auto;gap:14px;align-items:center;padding:14px 18px}.head{background:#f7f2fb;font-size:11px;font-weight:900;color:#766b80}.list article{border-top:1px solid #eee7f3}.name{display:flex;align-items:center;gap:11px}.name>b{width:40px;height:40px;display:grid;place-items:center;border-radius:12px;background:#f0e8fa;color:#5e2abb}.name span{font-weight:800}.list input{width:100%;border:1px solid #ddd3e6;border-radius:9px;padding:9px}.dates{display:grid;grid-template-columns:1fr 1fr;gap:6px}.toggle{display:flex;align-items:center;gap:7px}.toggle input{display:none}.toggle span{width:36px;height:21px;border-radius:99px;background:#d8d0df;position:relative}.toggle span:after{content:"";position:absolute;top:3px;left:3px;width:15px;height:15px;border-radius:50%;background:#fff}.toggle input:checked+span{background:#58a96d}.toggle input:checked+span:after{left:18px}.toggle b{font-size:11px}.list article>a{padding:9px 11px;border-radius:10px;background:#5e2abb;color:#fff;text-decoration:none;font-size:12px;font-weight:900;white-space:nowrap}.note{padding:14px 16px;border-radius:14px;background:#fff4ed;color:#765548}@media(max-width:900px){.head{display:none}.list article{grid-template-columns:1fr 1fr}.hero{align-items:flex-start;flex-direction:column}}@media(max-width:580px){.spreadAdmin header{padding:0 14px}.brand div{display:none}.wrap{padding:22px 14px}.hero{padding:24px}.hero h1{font-size:34px}.toolbar{flex-direction:column}.list article{grid-template-columns:1fr}.dates{grid-template-columns:1fr}}`}</style></main>;
}
