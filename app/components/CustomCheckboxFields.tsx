"use client";
import {readPlannerValue,writePlannerValue,plannerReadOnly} from "../lib/planner-client";

import {useEffect} from "react";
import {seniorPageHrefWithParams,seniorReturnHref} from "../lib/senior-planner-map";

const CUSTOM_OPTION_RE = /(?:^|\s)(?:(?:свой|своя|своё|свое|свои|другой|другая|другое|другие|иной|иная|иное|иные)(?:\s+(?:вариант|способ|цель|роль|образ|идея|ответ|формат|пункт|варианты))?|other(?:\s+(?:option|way|goal|role|image|idea|answer|format|item|evidence))?)(?:\s|$|:)/i;

function normalize(value:string){return value.replace(/\s+/g," ").trim()}
function keyFor(label:HTMLLabelElement,index:number,text:string){
  return `mars-custom-option:${location.pathname}:${new URLSearchParams(location.search).get("page")||""}:${index}:${normalize(text).slice(0,80)}`;
}

function plannerHref(path:string,page:number,isSenior=false){
  const params=new URLSearchParams(location.search);
  params.set("page",String(page));
  if(!params.get("mode"))params.set("mode","student");
  if(isSenior)params.set("senior","1");else params.delete("senior");
  return `${path}?${params.toString()}`;
}

function juniorHref(page:number){
  const path=page<=12?"/book":page<=15?"/book-next":page<=18?"/book-next2":page<=21?"/book-next3":page<=24?"/book-next4":page<=27?"/book-next5":page<=30?"/book-next6":page<=33?"/book-next7":page<=36?"/book-next8":"/book-next9";
  return plannerHref(path,page,false);
}

function seniorHref(page:number){
  return seniorPageHrefWithParams(page,location.search)||"/senior";
}

function plannerContext(){
  const params=new URLSearchParams(location.search);
  const isSenior=location.pathname.startsWith("/senior/unique")||params.get("senior")==="1";
  const isPlanner=location.pathname.startsWith("/book")||location.pathname.startsWith("/senior/unique");
  if(!isPlanner)return null;
  let page=Number(params.get("page")||0);
  if(isSenior&&location.pathname==="/book-next9"&&params.get("senior")==="1"){
    if(page===37)page=44;
    if(page===38)page=45;
  }
  const total=isSenior?45:38;
  if(!page||page<1||page>total)return null;
  return {page,total,isSenior};
}

export default function CustomCheckboxFields(){
  useEffect(()=>{
    const enhanceCustomOptions=()=>{
      const labels=Array.from(document.querySelectorAll<HTMLLabelElement>("label"));
      labels.forEach((label,index)=>{
        const option=label.querySelector<HTMLInputElement>('input[type="checkbox"],input[type="radio"]');
        if(!option||label.dataset.customCheckboxEnhanced==="1")return;

        const caption=label.querySelector("span")?.textContent||label.textContent||"";
        const text=normalize(caption);
        if(!CUSTOM_OPTION_RE.test(text))return;

        label.dataset.customCheckboxEnhanced="1";
        label.classList.add("customCheckboxOption");

        const input=document.createElement("input");
        input.type="text";
        input.className="customCheckboxText";
        input.placeholder=/\bother\b/i.test(text)?"Write your option":"Впиши свой вариант";
        input.setAttribute("aria-label",/\bother\b/i.test(text)?`${text}: your answer`:`${text}: свой ответ`);
        const storageKey=keyFor(label,index,text);
        input.value=readPlannerValue(storageKey)||"";
        input.dataset.plannerFieldKey=storageKey;

        const sync=()=>{
          input.disabled=!option.checked||plannerReadOnly();
          if(!input.disabled)requestAnimationFrame(()=>input.focus());
        };

        option.addEventListener("change",sync);
        option.addEventListener("click",()=>requestAnimationFrame(sync));
        if(option.type==="radio"&&option.name){
          document.querySelectorAll<HTMLInputElement>(`input[type="radio"][name="${CSS.escape(option.name)}"]`).forEach(radio=>{
            if(radio!==option)radio.addEventListener("change",sync);
          });
        }
        input.addEventListener("input",()=>writePlannerValue(storageKey,input.value));
        input.addEventListener("click",event=>event.stopPropagation());
        input.addEventListener("pointerdown",event=>event.stopPropagation());

        label.appendChild(input);
        sync();
      });
    };

    const refreshCustomOptions=()=>{
      document.querySelectorAll<HTMLInputElement>("input[data-planner-field-key]").forEach(input=>{
        input.value=readPlannerValue(input.dataset.plannerFieldKey||"")||"";
        const option=input.closest("label")?.querySelector<HTMLInputElement>('input[type="checkbox"],input[type="radio"]');
        input.disabled=!option?.checked||plannerReadOnly();
      });
    };
    window.addEventListener("mars-server-data-loaded",refreshCustomOptions);
    const enhanceSpreadTwoScale=()=>{
      const params=new URLSearchParams(location.search);
      if(location.pathname!=="/book"||params.get("page")!=="2")return;

      const scales=Array.from(document.querySelectorAll<HTMLElement>(".scale"));
      if(!scales.length)return;

      const first=scales[0];
      if(!first.previousElementSibling?.classList.contains("scaleColumnHeader")){
        const header=document.createElement("div");
        header.className="scaleColumnHeader";
        header.innerHTML='<span></span><div><b>Пока нет</b><b>Частично да</b><b>Да</b></div>';
        first.parentElement?.insertBefore(header,first);
      }

      const shortLabels=["🤔","🟡","✅"];
      const ariaLabels=["Пока нет","Частично да","Да"];
      scales.forEach(scale=>{
        const optionLabels=Array.from(scale.querySelectorAll<HTMLLabelElement>(".choices label"));
        optionLabels.forEach((label,index)=>{
          const span=label.querySelector("span");
          const input=label.querySelector<HTMLInputElement>('input[type="radio"]');
          if(span&&shortLabels[index])span.textContent=shortLabels[index];
          if(input&&ariaLabels[index])input.setAttribute("aria-label",ariaLabels[index]);
          if(ariaLabels[index])label.title=ariaLabels[index];
        });
      });
    };

    const enhancePlannerNavigation=()=>{
      const context=plannerContext();
      if(!context)return;
      const controls=Array.from(document.querySelectorAll<HTMLElement>("button,a"));
      controls.forEach(control=>{
        const text=normalize(control.textContent||"").toLowerCase();
        const isNext=text.includes("следующий")||text==="next"||text.includes("next →");
        const isPrevious=text.includes("предыдущий")||text.includes("previous");
        const isRouteLink=text.includes("к моему маршруту")||text.includes("к маршруту");

        if(isNext){
          const isLast=context.page>=context.total;
          if(control instanceof HTMLButtonElement)control.disabled=isLast;
          control.setAttribute("aria-disabled",isLast?"true":"false");
          control.classList.toggle("plannerNextDisabled",isLast);
          if(!isLast)control.dataset.plannerNext="1";else delete control.dataset.plannerNext;
        }

        if(isPrevious){
          const isFirst=context.page<=1;
          control.setAttribute("aria-disabled",isFirst?"true":"false");
          control.classList.toggle("plannerNextDisabled",isFirst);
          if(!isFirst)control.dataset.plannerPrevious="1";else delete control.dataset.plannerPrevious;
        }

        if(isRouteLink&&context.isSenior&&control instanceof HTMLAnchorElement){
          control.href=seniorReturnHref(location.search);
          control.dataset.seniorRoute="1";
        }
      });
    };

    const handlePlannerNavigation=(event:MouseEvent)=>{
      const target=(event.target as HTMLElement|null)?.closest<HTMLElement>("button,a");
      if(!target)return;
      const context=plannerContext();
      if(!context)return;


      const direction=target.dataset.plannerNext==="1"?1:target.dataset.plannerPrevious==="1"?-1:0;
      if(!direction)return;
      const destination=context.page+direction;
      if(destination<1||destination>context.total)return;

      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      if(context.isSenior)writePlannerValue("mars-senior-current-page",String(destination));
      else writePlannerValue("mars-book-current-page",String(destination));
      location.href=context.isSenior?seniorHref(destination):juniorHref(destination);
    };

    const enhance=()=>{
      enhanceCustomOptions();
      enhanceSpreadTwoScale();
      enhancePlannerNavigation();
    };

    enhance();
//    const observer=new MutationObserver(()=>requestAnimationFrame(enhance));
//    observer.observe(document.body,{childList:true,subtree:true});
    document.addEventListener("click",handlePlannerNavigation,true);
    window.addEventListener("popstate",enhance);
    return()=>{window.removeEventListener("mars-server-data-loaded",refreshCustomOptions);document.removeEventListener("click",handlePlannerNavigation,true);window.removeEventListener("popstate",enhance)};
  },[]);

  return <style jsx global>{`
    .customCheckboxOption{flex-wrap:wrap!important;align-items:center!important}
    .customCheckboxOption>span{flex:1;min-width:130px}
    .customCheckboxText{flex:1 1 220px;min-width:180px;border:0;border-bottom:1px solid #9d92a8;background:transparent;padding:5px 4px;font:13px/1.3 Inter,Arial,sans-serif;color:#2a2233;outline:none}
    .customCheckboxText:focus{border-bottom-color:#6330b5;box-shadow:0 1px 0 #6330b5}
    .customCheckboxText:disabled{opacity:.45;cursor:not-allowed}
    .compactNote{display:block!important;width:fit-content!important;max-width:min(100%,620px)!important;height:auto!important;min-height:0!important;align-self:start!important;justify-self:start!important;padding:7px 10px!important}
    .compactNote p{margin:3px 0 0!important}
    .scaleColumnHeader{display:grid;grid-template-columns:1.25fr 1fr;gap:8px;align-items:end;margin:5px 0 2px}
    .scaleColumnHeader>div{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}
    .scaleColumnHeader b{padding:6px 4px;border-radius:7px;background:#f2ecfa;color:#5c2eb3;text-align:center;font-size:11px;line-height:1.15}
    [data-planner-next="1"],[data-planner-previous="1"]{opacity:1!important;cursor:pointer!important;pointer-events:auto!important}
    .plannerNextDisabled{opacity:.35!important;cursor:not-allowed!important;pointer-events:none!important}
    @media(max-width:980px){.scaleColumnHeader{grid-template-columns:1fr}.scaleColumnHeader>span{display:none}}
    @media(max-width:650px){.customCheckboxText{flex-basis:100%;margin-left:25px}.compactNote{max-width:100%!important}.scaleColumnHeader b{font-size:10px;padding:5px 2px}}
  `}</style>;
}
