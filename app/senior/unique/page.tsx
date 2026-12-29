"use client";
import {usePlannerField,readPlannerValue,writePlannerValue} from "../../lib/planner-client";

import {useEffect,useState} from "react";
import {usePlannerPageAccess} from "../../lib/use-planner-page-access";
import {seniorPageHrefWithParams,seniorReturnHref} from "../../lib/senior-planner-map";
import PlannerAttachment from "../../components/PlannerAttachment";

type FieldProps={id:string;label:string;rows?:number};
function useStored(id:string){return usePlannerField(`mars-senior-${id}`)}
function Field({id,label,rows=4}:FieldProps){const[v,setV,readOnly]=useStored(id);return <label className="field"><b>{label}</b><textarea rows={rows} value={v} readOnly={readOnly} onChange={e=>setV(e.target.value)}/></label>}
function Checks({id,items}:{id:string;items:string[]}){const[v,setV,readOnly]=useStored(id),a=v?v.split("||"):[];return <div className="checks">{items.map(x=><label key={x}><input type="checkbox" checked={a.includes(x)} disabled={readOnly} onChange={()=>setV(a.includes(x)?a.filter(y=>y!==x).join("||"):[...a,x].join("||"))}/><span>{x}</span></label>)}</div>}
function Note({title,text}:{title:string;text:string}){return <aside className="compactNote"><b>{title}</b><p>{text}</p></aside>}
function Pages({n,left,right}:{n:number;left:React.ReactNode;right:React.ReactNode}){return <><article className="page left"><div className="num">{n}</div>{left}</article><article className="page right">{right}</article></>}

function Spread29(){return <Pages n={29} left={<><p className="eyebrow">МОЯ ПРОЕКТНАЯ ВСЕЛЕННАЯ</p><h1>Мои проекты: карта влияния</h1><p>Посмотри на свои проекты не как на список, а как на систему действий, результатов и влияния.</p><Field id="p29-projects" label="Какие проекты и инициативы я реализовал(а)?" rows={10}/><Field id="p29-role" label="Какова была моя личная роль в каждом из них?" rows={8}/><Field id="p29-action" label="Что именно сделал(а) лично я?" rows={8}/><Note title="💡 СОВЕТ" text="Для портфолио важно отделять результат команды от твоего личного вклада. Пиши через действия: организовал(а), исследовал(а), договорился(лась), разработал(а), проверил(а)."/></>} right={<><h1>Где возникло влияние?</h1><Field id="p29-people" label="На каких людей, команды или сообщества повлиял проект?" rows={7}/><Field id="p29-change" label="Что изменилось благодаря проекту?" rows={8}/><Field id="p29-proof" label="Какими фактами, цифрами, отзывами или материалами это подтверждается?" rows={8}/><Checks id="p29-level" items={["Изменение для конкретного человека","Изменение для команды","Изменение для школы или сообщества","Изменение для городской среды","Другое"]}/><Field id="p29-main" label="Главный проект, который лучше всего показывает меня:" rows={5}/><Field id="p29-notes" label="Заметки" rows={7}/><PlannerAttachment id="senior-p29-proof" title="Фото или изображение, подтверждающее мой проектный опыт"/></>}/>}

function Spread30(){return <Pages n={30} left={<><p className="eyebrow">МОЯ ПРОЕКТНАЯ ВСЕЛЕННАЯ</p><h1>Реализация и эффект — что реально изменилось благодаря проекту</h1><p className="subtitle">Для CV, портфолио, олимпиад, поступления и реальных стажировок</p><h2>Три фактических результата (внешних)</h2><Field id="p30-result1" label="1." rows={4}/><Field id="p30-result2" label="2." rows={4}/><Field id="p30-result3" label="3." rows={4}/><Field id="p30-effects" label="Эффекты для команды/среды:" rows={7}/><Field id="p30-cv-result" label="👉 Результат, который подходит под CV и портфолио:" rows={7}/></>} right={<><h1>Медиа-след: подтверждение моего опыта</h1><Checks id="p30-media" items={["Публикация на сайте МАРС","Упоминание в Telegram / VK","Публикация в городских СМИ","Интервью / сюжет","Публичная защита (МАРСФЕСТ, Partners Day)","Видеоматериалы / фото","Презентации","Портфолио проекта","Другое"]}/><p className="hint">Очень важно для резюме — это делает историю реальной.</p><Field id="p30-links" label="👉 Ссылки, фото, QR-коды:" rows={8}/><h2>Мой проектный портрет (1–2 фразы для резюме)</h2><Field id="p30-person" label="Я — человек, который…" rows={5}/><Field id="p30-way" label="Мой способ действия — …" rows={4}/><Field id="p30-can" label="Я умею…" rows={4}/><Field id="p30-proof2" label="Я доказал(а) это через…" rows={4}/><Field id="p30-final" label="👉 Итоговая фраза для CV:" rows={6}/></>}/>}

function Spread31(){return <Pages n={31} left={<><p className="eyebrow">МОТИВАЦИОННОЕ ПИСЬМО</p><h1>Конструктор мотивационного письма</h1><h2>1. Куда и зачем я подаюсь?</h2><Field id="p31-place" label="Программа / конкурс / стажировка / профиль:" rows={4}/><Field id="p31-why" label="Почему мне действительно важно туда попасть?" rows={7}/><h2>2. Кто я в действии?</h2><Field id="p31-example" label="Какой проектный опыт лучше всего показывает мои качества?" rows={7}/><Field id="p31-role" label="Что сделал(а) лично я и какую ответственность взял(а)?" rows={7}/><Note title="🧭 ВАЖНО" text="Сильное письмо не перечисляет качества, а доказывает их через конкретные ситуации, действия и результаты."/></>} right={<><h1>Собери аргументацию</h1><Field id="p31-match" label="Как мой опыт связан с требованиями программы?" rows={7}/><Field id="p31-value" label="Что я могу привнести в сообщество, команду или проект?" rows={7}/><Field id="p31-growth" label="Чему я хочу научиться и какой следующий шаг сделать?" rows={7}/><Field id="p31-draft" label="Черновик ключевого абзаца мотивационного письма:" rows={14}/><Checks id="p31-check" items={["Есть конкретный пример","Понятен мой личный вклад","Есть факты и результаты","Понятна мотивация","Показана связь с будущей целью","Другое"]}/><Field id="p31-notes" label="Заметки" rows={7}/></>}/>}

const spreads=[Spread29,Spread30,Spread31];
export default function SeniorUnique(){const[page,setPage]=useState(()=>{
  if(typeof window==="undefined")return 29;
  const n=Number(new URLSearchParams(window.location.search).get("page")||29);
  return Math.min(31,Math.max(29,n));
});useEffect(()=>{
  writePlannerValue("mars-senior-current-page",String(page));
  const params=new URLSearchParams(window.location.search);
  params.set("page",String(page));
  history.replaceState(null,"",`/senior/unique?${params.toString()}`);
  window.scrollTo({top:0,behavior:"smooth"})
},[page]);
const params=typeof window!=="undefined"?new URLSearchParams(window.location.search):null;
const {accessChecked,hasPageAccess}=usePlannerPageAccess(
  page,
  "senior",
  typeof window==="undefined"||!["admin-edit","teacher","methodist"].includes(params?.get("mode")||"")
);

if(!accessChecked||!hasPageAccess){
  return <main style={{
    minHeight:"100vh",
    display:"grid",
    placeItems:"center",
    fontFamily:"Inter,Arial,sans-serif",
    color:"#5e2abb",
    background:"#f7f4fb"
  }}>
    Проверяем доступ…
  </main>;
}

const Spread=spreads[page-29];return <main><header><div className="brand"><img src="/mars-logo.svg" alt="МАРС"/><div><b>Живая планёрка</b><span>8–11 уровни</span></div></div><div className="meta">Разворот {page} из 45</div><a href={seniorReturnHref(window.location.search)}>← К маршруту</a></header><section className="frame"><div className="spread"><Spread/></div></section><footer><a className="button" href={page===29?(seniorPageHrefWithParams(28,window.location.search)||"/senior"):"#"} onClick={e=>{if(page>29){e.preventDefault();setPage(p=>p-1)}}}>← Предыдущий</a><span>{page} / 45</span><button onClick={()=>{if(page===31){const href=seniorPageHrefWithParams(32,window.location.search);if(href)location.href=href;return;}setPage(p=>Math.min(31,p+1));}}>Следующий →</button></footer><style jsx global>{`*{box-sizing:border-box}html,body{margin:0;background:#e9e5ed;color:#2b2432;font-family:Inter,Arial,sans-serif}main{min-height:100vh;padding-bottom:24px}header{height:72px;display:flex;align-items:center;gap:22px;padding:0 28px;background:#fff;border-bottom:1px solid #ded7e4;position:sticky;top:0;z-index:20}.brand{display:flex;align-items:center;gap:12px}.brand img{width:72px}.brand div{display:grid}.brand b{color:#5220a8}.brand span{font-size:12px;color:#8a8191}.meta{margin-left:auto;padding:8px 11px;border-radius:999px;background:#f1ecf7;color:#6130b5;font-size:13px;font-weight:800}header a{color:#5220a8;text-decoration:none;font-weight:800;font-size:13px}.frame{padding:18px 22px 10px}.spread{max-width:1420px;margin:auto;display:grid;grid-template-columns:1fr 1fr;filter:drop-shadow(0 24px 40px #2d203b28)}.page{min-height:850px;background:#fffdf8;padding:28px 32px 24px;position:relative;overflow:hidden}.left{border-radius:18px 0 0 18px;border-right:1px solid #ddd4e2}.right{border-radius:0 18px 18px 0;border-left:1px solid #efe9f2}.num{position:absolute;right:30px;top:22px;font:800 42px Georgia;color:#f05b37}.eyebrow{margin:0 0 7px;color:#7444c6;font-size:10px;font-weight:900;letter-spacing:.11em}.page h1{margin:0 0 10px;font:800 34px/1.08 Georgia;max-width:84%}.page h2{margin:13px 0 8px;font:800 21px Georgia}.page p,.page li{line-height:1.45}.subtitle{font-weight:700;color:#6f6279}.hint{font-size:12px;color:#766b7e}.field{display:grid;gap:6px;border:1px solid #cfc5bb;padding:8px 9px 6px;margin:7px 0;background:#fffefb}.field b{font:700 14px Georgia}.field textarea{width:100%;border:0;outline:0;resize:vertical;font:13px/1.6 Inter;background:repeating-linear-gradient(to bottom,transparent 0,transparent 23px,#ddd7cf 24px);min-height:46px;color:#2a2233}.compactNote{padding:7px 10px;border:1px solid #c8b3ed;border-radius:6px;margin:8px 0;font-size:12px;line-height:1.35;display:block;width:fit-content;max-width:min(100%,620px);height:auto;background:#f6f0ff}.compactNote p{margin:3px 0 0}.checks{display:grid;gap:6px}.checks label{display:flex;gap:8px;align-items:flex-start;padding:7px 8px;border:1px solid #ddd5cd;border-radius:8px;background:#fff;font-size:13px;line-height:1.35}footer{max-width:1420px;margin:12px auto 0;padding:0 22px;display:flex;justify-content:space-between;align-items:center}footer button,.button{border:0;border-radius:12px;padding:11px 15px;background:#5b27b1;color:#fff;font-weight:800;text-decoration:none}footer button:disabled{opacity:.35}footer span{font-weight:900;color:#5b27b1}@media(max-width:980px){header{padding:0 16px}.brand div{display:none}.frame{padding:12px}.spread{grid-template-columns:1fr}.page{min-height:auto;border-radius:14px!important;border:0!important}.right{margin-top:12px}}@media(max-width:650px){header{height:62px}.page{padding:22px 16px}.page h1{font-size:29px}footer button,.button{font-size:12px;padding:9px 10px}}`}</style></main>}
