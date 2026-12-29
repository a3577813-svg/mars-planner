"use client";
import {useEffect,useState} from "react";
export default function PlannerSaveStatus(){
 const[state,setState]=useState<"idle"|"loading"|"saving"|"saved"|"error">("idle");
 useEffect(()=>{
  const listener=(e:Event)=>setState((e as CustomEvent).detail);
  window.addEventListener("mars-save-state",listener);
  return()=>window.removeEventListener("mars-save-state",listener);
 },[]);
 if(state==="idle")return null;
 return <div role="status" aria-live="polite" className="periodSave" style={{position:"fixed",right:16,bottom:16,zIndex:1200,padding:"12px 16px",borderRadius:12,background:state==="error"?"#ffe3df":"#f0ebfb",color:state==="error"?"#862d24":"#432080",maxWidth:360,font:"600 13px Arial",boxShadow:"0 3px 15px #27124a20"}}>
  {state==="loading"?"Загружаем ответы…":state==="saving"?"Сохранение…":state==="saved"?"✓ Изменения сохранены":"Не удалось загрузить или сохранить данные. Не закрывайте страницу; проверьте соединение и актуальность периода."}
  <style jsx>{`@media print{.periodSave{display:none}}`}</style>
 </div>;
}
