"use client";
import {periodFetch} from "../lib/period-client";
import {readPlannerValue,writePlannerValue,plannerKeys} from "../lib/planner-client";

import Link from "next/link";
import {useEffect,useState} from "react";

const route=[
 {n:1,title:"Моя экспедиция к идее"},{n:2,title:"Сканирование локации"},{n:3,title:"Моё состояние и впечатления"},{n:4,title:"Путевой лист экспедиции: Никола-Ленивец"},{n:5,title:"Рефлексия экспедиции «Никола-Ленивец»"},{n:6,title:"Штаб-квартира проекта"},{n:7,title:"Карта знаний и дефицитов"},{n:8,title:"От Ленивца до Абхазии"},{n:9,title:"План действий в поезде"},{n:10,title:"План пилотирования на МАРСфесте"},{n:11,title:"Разбор полётов. Абхазия"},{n:12,title:"Самые яркие открытия Абхазии"},{n:13,title:"Финальный план: МАРСфест завтра"},{n:14,title:"Проект в работе"},{n:15,title:"От МАРСфеста до Partners Day"},{n:16,title:"Моя экспедиция после Partners Day"},{n:17,title:"Лист договорённостей с Partners Day"},{n:18,title:"Командная динамика и открытия"},{n:19,title:"Экспедиционный отчёт: от идеи к презентации"},{n:20,title:"Сканирование локации после Partners Day"},{n:21,title:"Моя проектная вселенная"},{n:22,title:"Моё видео и цитата: выбор и смысл"},{n:23,title:"Моя позиция и личная история"},{n:24,title:"Сценарий трёхминутного видео"},{n:25,title:"Моя точка силы"},{n:26,title:"Моя точка роста"},{n:27,title:"Моя минута силы"},{n:28,title:"Мои заметки и расчёты"},{n:29,title:"Проекты, которые зажигают меня"},{n:30,title:"Где про мой проект говорили?"},{n:31,title:"Дорожная карта миссии"},{n:32,title:"Карта экспертов и партнёров"},{n:33,title:"Блок рисков и барьеров"},{n:34,title:"Лист договорённостей с Partners Day"},{n:35,title:"Бюджет миссии и ресурсы"},{n:36,title:"Свободное пространство: заметки и расчёты"},{n:37,title:"Моё путешествие в Великий Новгород"},{n:38,title:"Игра «Уездный город N»: образ и стратегия"}
];
const firstKeys=["p1-project-a","p1-project-b","p1-spark","p1-role-feeling","p1-role-next","p1-team","p1-did","p1-success","p1-fail"];
const hrefFor=(n:number)=>n<=12?`/book?page=${n}&mode=student`:n<=15?`/book-next?page=${n}&mode=student`:n<=18?`/book-next2?page=${n}&mode=student`:n<=21?`/book-next3?page=${n}&mode=student`:n<=24?`/book-next4?page=${n}&mode=student`:n<=27?`/book-next5?page=${n}&mode=student`:n<=30?`/book-next6?page=${n}&mode=student`:n<=33?`/book-next7?page=${n}&mode=student`:n<=36?`/book-next8?page=${n}&mode=student`:`/book-next9?page=${n}&mode=student`;

export default function StudentDashboard(){
 const[filled,setFilled]=useState(0);
 const[currentPage,setCurrentPage]=useState(1);
 const[allowedPages,setAllowedPages]=useState<number[]|null>(null);
 const[submission,setSubmission]=useState<any>(null);
 const[submitLoading,setSubmitLoading]=useState(false);
 const[submitError,setSubmitError]=useState("");
 const[tutorComment,setTutorComment]=useState("");
 const[studentLabel,setStudentLabel]=useState("");

 useEffect(()=>{
   const refresh=()=>{
     setFilled(firstKeys.filter(k=>(readPlannerValue(`mars-book-${k}`)||"").trim()).length);
     const saved=Number(readPlannerValue("mars-book-current-page")||"1");
     setCurrentPage(Math.min(38,Math.max(1,saved||1)));
   };

   refresh();
   window.addEventListener("focus",refresh);
   window.addEventListener("mars-server-data-loaded",refresh);
   return()=>{window.removeEventListener("focus",refresh);window.removeEventListener("mars-server-data-loaded",refresh)};
 },[]);

 useEffect(()=>{periodFetch("/api/student/comment",{credentials:"include",cache:"no-store"}).then(r=>r.json()).then(data=>{if(data?.ok)setTutorComment(data.comment||"");}).catch(()=>{});},[]);
 useEffect(()=>{
   periodFetch("/api/planner/submit",{
     credentials:"include",
     cache:"no-store"
   })
     .then(r=>r.json())
     .then(data=>{
       if(data?.ok)setSubmission(data.submission||null);
     })
     .catch(()=>{});

   periodFetch("/api/student/access",{credentials:"include",cache:"no-store"})
     .then(async response=>{
       const data=await response.json();
       if(!response.ok||!data.ok)throw new Error(data.error||"Ошибка загрузки доступа");

       setStudentLabel(data.displayName||data.studentId||"");

       const pages=Array.isArray(data.allowedPages)
         ?data.allowedPages.map(Number).filter((n:number)=>Number.isInteger(n)&&n>=1&&n<=38)
         :[];

       setAllowedPages(pages);

       if(pages.length&&!pages.includes(currentPage)){
         const next=pages[0];
         setCurrentPage(next);
         writePlannerValue("mars-book-current-page",String(next));
       }
     })
     .catch(error=>console.error("Student access load error:",error));
 },[currentPage]);

 const visibleRoute=allowedPages===null?route:route.filter(item=>allowedPages.includes(item.n));
 const progress=Math.round((filled/firstKeys.length)*100);
 const current=visibleRoute.find(x=>x.n===currentPage)||visibleRoute[0]||route[0];
 useEffect(()=>{
   if(!submission||submission.status!=="generating")return;

   const timer=window.setInterval(async()=>{
     try{
       const response=await periodFetch("/api/planner/submit",{
         credentials:"include",
         cache:"no-store"
       });

       const data=await response.json();

       if(response.ok&&data?.ok){
         setSubmission(data.submission||null);

         if(data.submission?.status!=="generating"){
           window.clearInterval(timer);
         }
       }
     }catch{}
   },3000);

   return()=>window.clearInterval(timer);
 },[submission?.status]);

 const hasAccess=visibleRoute.length>0;

 const submitPlanner=async()=>{
   setSubmitError("");
   setSubmitLoading(true);

   try{
     const response=await periodFetch("/api/planner/submit",{
       method:"POST",
       credentials:"include"
     });

     const data=await response.json();

     if(!response.ok||!data.ok){
       throw new Error(data.error||"Не удалось завершить планёрку");
     }

     setSubmission(data.submission);
   }catch(error:any){
     setSubmitError(error?.message||"Ошибка завершения планёрки");
   }finally{
     setSubmitLoading(false);
   }
 };
 return <main className="studentCabinet"><header><div className="brand"><img src="/mars-logo.svg" alt="МАРС"/><div><b>ПРОЕКТИРУЕМ БУДУЩЕЕ</b><span>Личный кабинет ученика</span></div></div><div className="identity"><strong>{studentLabel||"Ученик"} · 5–7 уровни</strong><Link href="/">Выйти</Link></div></header><section className="wrap"><div className="hero"><div><p className="eyebrow">ТВОЙ ЛИЧНЫЙ МАРШРУТ</p><h1>Продолжим проектное путешествие?</h1><p>Планёрка сохраняет твои идеи, решения и открытия на каждом этапе.</p>{hasAccess?<Link className="primary" href={hrefFor(current.n)}>Продолжить планёрку →</Link>:<span className="noAccess">Пока нет назначенных разворотов</span>}</div><div className="progress"><div className="ring" style={{background:`conic-gradient(#ff6547 ${Math.max(progress,3)}%,#ffffff2d 0)`}}><strong>{currentPage}</strong><span>из 38</span></div><b>Текущий разворот</b><small>{current.title}</small></div></div><div className="grid"><section className="routeCard"><div className="cardTitle"><div><p className="eyebrow">ПЛАНЁРКА</p><h2>Мой маршрут</h2></div><span>Доступно {visibleRoute.length} разворотов</span></div><div className="routeList">{visibleRoute.map(item=>{const status=item.n===currentPage?"current":item.n<currentPage?"done":"next";return <Link key={item.n} href={hrefFor(item.n)} className={status}><span className="num">{String(item.n).padStart(2,"0")}</span><div><b>{item.title}</b><small>{status==="current"?"Открыт сейчас":status==="done"?"Уже доступен":"Доступен"}</small></div><span className="arrow">→</span></Link>})}</div></section><aside><section className="panel accent"><p className="eyebrow">СЕЙЧАС В ФОКУСЕ</p><h3>Разворот {String(currentPage).padStart(2,"0")}</h3><p>{current.title}</p>{hasAccess&&<Link href={hrefFor(current.n)}>Открыть разворот</Link>}</section><section className="panel submitPanel">
  <p className="eyebrow">ЗАВЕРШЕНИЕ ПЛАНЁРКИ</p>

  {submission?.status==="generating"
    ?<>
      <h3>Формируем итоговый PDF…</h3>
      <p>Это может занять около минуты. Страницу можно оставить открытой — статус обновится автоматически.</p>
    </>
    :submission?.status==="submitted"
    ?<>
      <h3>Планёрка сдана ✓</h3>
      <p>
        {submission.submitted_at
          ?`Дата сдачи: ${new Date(submission.submitted_at).toLocaleString("ru-RU")}`
          :"Сдача зафиксирована"}
      </p>
      {submission.pdf_path&&
        <a href="/api/planner/pdf" target="_blank" rel="noreferrer">
          Скачать итоговый PDF
        </a>
      }
      <button onClick={submitPlanner} disabled={submitLoading}>
        {submitLoading?"Обновляем…":"Обновить итоговый PDF"}
      </button>
    </>
    :submission?.status==="error"
    ?<>
      <h3>Не удалось сформировать PDF</h3>
      <p>Попробуй ещё раз. Если ошибка повторится — сообщи администратору.</p>
      <button onClick={submitPlanner} disabled={submitLoading}>
        {submitLoading?"Запускаем…":"Повторить"}
      </button>
    </>
    :<>
      <h3>Готов(а) завершить?</h3>
      <p>После нажатия система сформирует итоговый PDF и отправит планёрку администратору.</p>
      <button onClick={submitPlanner} disabled={submitLoading}>
        {submitLoading?"Запускаем…":"Завершить планёрку"}
      </button>
    </>
  }

  {submitError&&<div className="submitError">{submitError}</div>}
</section>

 <section className="panel"><p className="eyebrow">КОММЕНТАРИЙ ТЬЮТОРА</p>{tutorComment?<><h3>Комментарий тьютора</h3><p>{tutorComment}</p></>:<><h3>Пока нет новых комментариев</h3><p>Когда тьютор оставит заметку, она появится здесь.</p></>}</section></aside></div></section><style jsx global>{`
*{box-sizing:border-box}body{margin:0;font-family:Inter,Arial,sans-serif;background:#f7f4fb;color:#2e2440}.studentCabinet{min-height:100vh;background:radial-gradient(circle at 7% 8%,#fff1e9 0,transparent 28%),radial-gradient(circle at 94% 12%,#eee5ff 0,transparent 30%),#f8f6fb}header{height:78px;padding:0 34px;background:#ffffffdf;border-bottom:1px solid #e9e2ef;display:flex;align-items:center;justify-content:space-between}.brand{display:flex;align-items:center;gap:15px}.brand img{width:80px}.brand div{display:grid;gap:3px}.brand b{font-size:10px;letter-spacing:.15em;color:#ff5c3b}.brand span{font-size:14px;font-weight:800;color:#5530a4}.identity{display:flex;align-items:center;gap:16px}.identity strong{color:#442573}.identity a{padding:9px 13px;border-radius:13px;background:#f0e9fa;color:#5b2cb8;text-decoration:none;font-weight:800}.wrap{max-width:1320px;margin:auto;padding:42px 32px 70px}.hero{background:linear-gradient(125deg,#4e20a7,#6d2ed0 65%,#7d38dc);color:#fff;border-radius:34px;padding:38px 44px;display:grid;grid-template-columns:1fr 250px;align-items:center;box-shadow:0 28px 70px #4b229326}.eyebrow{margin:0 0 8px;font-size:11px;font-weight:900;letter-spacing:.14em;color:#7954bd}.hero .eyebrow{color:#ffb39b}.hero h1{font-size:clamp(34px,5vw,58px);line-height:1.02;letter-spacing:-.04em;margin:0 0 14px}.hero p{max-width:650px;color:#ece3ff;line-height:1.5}.primary{display:inline-flex;margin-top:12px;padding:14px 18px;border-radius:15px;background:#ff5b3c;color:#fff;text-decoration:none;font-weight:900}.noAccess{display:inline-block;margin-top:12px;padding:12px 15px;border-radius:14px;background:#ffffff20;color:#fff;font-weight:800}.progress{text-align:center}.ring{width:160px;height:160px;border-radius:50%;margin:0 auto 12px;display:grid;place-content:center;box-shadow:inset 0 0 0 18px #5c25b8}.ring strong{font-size:42px}.ring span{font-size:12px;color:#dcd0f4}.progress b,.progress small{display:block}.progress small{margin-top:4px;color:#ded2f4}.grid{display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:24px;margin-top:24px}.routeCard,.panel{background:#fff;border:1px solid #ece5f2;border-radius:27px;box-shadow:0 18px 48px #3b2a5510}.routeCard{padding:27px}.cardTitle{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:16px}.cardTitle h2{margin:0;color:#432172;font-size:29px}.cardTitle>span{background:#f2ecfa;color:#6b3bc4;padding:8px 12px;border-radius:999px;font-size:12px;font-weight:800}.routeList{display:grid;gap:9px}.routeList a{display:flex;align-items:center;gap:13px;padding:14px;border:1px solid #eee7f3;border-radius:18px;text-decoration:none;color:#4e4657;background:#fcfbfd}.routeList a.current{background:#fff4ef;border-color:#ffd3c5}.routeList a.done{background:#f3faf5;border-color:#d7eadb}.routeList a.next{opacity:.82}.num{width:42px;height:42px;border-radius:13px;background:#f0e9fa;color:#6633bf;display:grid;place-items:center;font-weight:900}.routeList a.current .num{background:#ffdfd5;color:#d84a2e}.routeList div{display:grid;gap:3px;flex:1}.routeList small{color:#8b8294}.arrow{font-weight:900;color:#ff5a39}aside{display:grid;gap:16px;align-content:start}.panel{padding:23px}.panel h3{margin:4px 0 8px;color:#442172;font-size:22px}.panel p{line-height:1.45;color:#756d7d}.panel a{display:inline-block;margin-top:8px;padding:10px 13px;border-radius:12px;background:#5e2abb;color:#fff;text-decoration:none;font-weight:800}.submitPanel button{margin-top:10px;border:0;border-radius:12px;padding:11px 14px;background:#ff5b3c;color:#fff;font-weight:900;cursor:pointer}.submitPanel button:disabled{opacity:.55}.submitPanel small{display:block;margin-top:9px;color:#8a8191;line-height:1.4}.submitError{margin-top:10px;color:#b94b38;font-weight:700;font-size:13px}.accent{background:linear-gradient(145deg,#fff3ed,#fff);border-color:#ffd7ca}@media(max-width:900px){.grid{grid-template-columns:1fr}.hero{grid-template-columns:1fr 210px}}@media(max-width:650px){header{padding:0 16px}.brand div,.identity strong{display:none}.wrap{padding:22px 14px 50px}.hero{grid-template-columns:1fr;padding:28px}.progress{margin-top:28px}.hero h1{font-size:36px}}
`}</style></main>}
