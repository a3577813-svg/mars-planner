export const middleItems=[
 {n:1,title:"Моя экспедиция к идее"},{n:2,title:"Сканирование локации"},{n:3,title:"Моё состояние и впечатления"},{n:4,title:"Путевой лист экспедиции: Никола-Ленивец"},{n:5,title:"Рефлексия экспедиции «Никола-Ленивец»"},{n:6,title:"Штаб-квартира проекта"},{n:7,title:"Карта знаний и дефицитов"},{n:8,title:"От Ленивца до Абхазии"},{n:9,title:"План действий в поезде"},{n:10,title:"План пилотирования на МАРСфесте"},{n:11,title:"Разбор полётов. Абхазия"},{n:12,title:"Самые яркие открытия Абхазии"},{n:13,title:"Финальный план: МАРСфест завтра"},{n:14,title:"Проект в работе"},{n:15,title:"От МАРСфеста до Partners Day"},{n:16,title:"Моя экспедиция после Partners Day"},{n:17,title:"Лист договорённостей с Partners Day"},{n:18,title:"Командная динамика и открытия"},{n:19,title:"Экспедиционный отчёт: от идеи к презентации"},{n:20,title:"Сканирование локации после Partners Day"},{n:21,title:"Моя проектная вселенная"},{n:22,title:"Моё видео и цитата: выбор и смысл"},{n:23,title:"Моя позиция и личная история"},{n:24,title:"Сценарий трёхминутного видео"},{n:25,title:"Моя точка силы"},{n:26,title:"Моя точка роста"},{n:27,title:"Моя минута силы"},{n:28,title:"Мои заметки и расчёты"},{n:29,title:"Проекты, которые зажигают меня"},{n:30,title:"Где про мой проект говорили?"},{n:31,title:"Дорожная карта миссии"},{n:32,title:"Карта экспертов и партнёров"},{n:33,title:"Блок рисков и барьеров"},{n:34,title:"Лист договорённостей с Partners Day"},{n:35,title:"Бюджет миссии и ресурсы"},{n:36,title:"Свободное пространство: заметки и расчёты"},{n:37,title:"Моё путешествие в Великий Новгород"},{n:38,title:"Игра «Уездный город N»: образ и стратегия"}
];
export const middleHref=(n:number)=>n<=12?`/book?page=${n}&mode=student`:n<=15?`/book-next?page=${n}&mode=student`:n<=18?`/book-next2?page=${n}&mode=student`:n<=21?`/book-next3?page=${n}&mode=student`:n<=24?`/book-next4?page=${n}&mode=student`:n<=27?`/book-next5?page=${n}&mode=student`:n<=30?`/book-next6?page=${n}&mode=student`:n<=33?`/book-next7?page=${n}&mode=student`:n<=36?`/book-next8?page=${n}&mode=student`:`/book-next9?page=${n}&mode=student`;
export type MiddleItem=(typeof middleItems)[number];
export type Assignment={page:number;week:string;start:string;end:string;visible:boolean};
export type PageStatus="empty"|"progress"|"done";
export type PlannerEntry={field_key:string;value:string};
export type PlannerAttachment={attachment_key:string;has_image:boolean;caption:string};

export const middleNav=[
 {href:"/student",label:"Главная",icon:"⌂"},
 {href:"/student?view=planner",label:"Моя планёрка",icon:"▣"},
 {href:"/student#projects",label:"Мои проекты",icon:"◇"},
 {href:"/student#materials",label:"Мои материалы",icon:"▱"},
 {href:"/student#comments",label:"Комментарии",icon:"▢"},
 {href:"/student#submit",label:"Итоговая сдача",icon:"▤"}
];

// Same approximate fill heuristic as the original 5–7 dashboard. Only
// current-period server responses are used; a completed card is not a grade.
export function middleStatuses(entries:PlannerEntry[],attachments:PlannerAttachment[]){
 const stats=Array.from({length:39},()=>({count:0,substantial:0}));
 function add(page:number,value:string,substantial=false){
  if(page<1||page>38||!value.trim())return;
  stats[page].count++;
  if(substantial||value.trim().length>=18)stats[page].substantial++;
 }
 for(const entry of entries){
  const match=entry.field_key.match(/^mars-book-p(\d+)-/);
  if(match)add(Number(match[1]),entry.value||"");
 }
 for(const item of attachments){
  const match=item.attachment_key.match(/^middle-p(\d+)-/);
  if(!match)continue;
  if(item.has_image)add(Number(match[1]),"image",true);
  add(Number(match[1]),item.caption||"");
 }
 const status:Record<number,PageStatus>={};
 for(let n=1;n<=38;n++)status[n]=stats[n].count===0?"empty":stats[n].count>=3||stats[n].substantial>=2?"done":"progress";
 return status;
}
export function localDay(now=new Date()){
 return [now.getFullYear(),String(now.getMonth()+1).padStart(2,"0"),String(now.getDate()).padStart(2,"0")].join("-");
}
export function routeModel(allowed:number[],assignments:Assignment[],status:Record<number,PageStatus>,today=localDay()){
 const byPage=new Map(assignments.map(a=>[Number(a.page),a]));
 const visible=middleItems.filter(item=>allowed.includes(item.n)&&byPage.get(item.n)?.visible!==false)
  .map(item=>{const assignment=byPage.get(item.n);return {...item,assignment,status:status[item.n]??"empty",future:!!assignment?.start&&assignment.start>today}});
 const open=visible.filter(item=>!item.future);
 const current=open.find(item=>item.status==="progress")||open.find(item=>item.status==="empty")||open[open.length-1]||null;
 const done=open.filter(item=>item.status==="done").length;
 const inProgress=open.filter(item=>item.status==="progress").length;
 return {visible,open,current,done,inProgress,empty:open.length-done-inProgress,future:visible.length-open.length,
  percent:open.length?Math.round(done/open.length*100):0};
}
export type RouteItem=ReturnType<typeof routeModel>["visible"][number];
