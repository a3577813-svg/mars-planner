"use client";
import {useEffect,useState} from "react";
import {clientPeriod,periodFetch,roleKind} from "./period-client";

const data=new Map<string,Map<string,string>>();
const loaded=new Set<string>();
const timers=new Map<string,ReturnType<typeof setTimeout>>();
let pending=0;
let failed=false;
function status(){if(typeof window!=="undefined")window.dispatchEvent(new CustomEvent("mars-save-state",{detail:failed?"error":pending||timers.size?"saving":"saved"}))}
function scope(){
  const c=clientPeriod();
  if(!c||typeof window==="undefined")return "";
  const kind=roleKind(),actor=c.actors[kind];
  if(!actor)return "";
  const q=new URLSearchParams(location.search);
  return c.period.id+":"+actor+":"+(kind==="staff"?q.get("student")||"":"");
}
function currentMap(){
  const key=scope();
  if(!data.has(key))data.set(key,new Map());
  return data.get(key)!;
}
function mappedKey(key:string){
  if(typeof window!=="undefined"&&new URLSearchParams(location.search).get("senior")==="1"&&location.pathname.startsWith("/book")&&key.startsWith("mars-book-")&&key!=="mars-book-current-page")
    return key.replace(/^mars-book-/,"mars-senior-shared-");
  return key;
}
function navKey(key:string){return ["mars-book-current-page","mars-senior-current-page"].includes(key)}
function scopedNavKey(key:string){return "mars-period-ui:"+scope()+":"+key}
export function readPlannerValue(key:string){
  if(typeof window==="undefined"||!scope())return null;
  if(navKey(key)){try{return localStorage.getItem(scopedNavKey(key))}catch{return null}}
  return currentMap().get(mappedKey(key))??null;
}
export function plannerKeys(){return Array.from(currentMap().keys())}
export function plannerReady(){return !!scope()&&loaded.has(scope())}
export function plannerReadOnly(){
  return typeof window==="undefined"||roleKind()!=="student"||new URLSearchParams(location.search).get("pdf")==="1"||!plannerReady();
}
export function writePlannerValue(key:string,value:string){
  if(!scope())return;
  if(navKey(key)){try{localStorage.setItem(scopedNavKey(key),value)}catch{};return}
  if(plannerReadOnly())return;
  const scopeKey=scope(),fieldKey=mappedKey(key);
  currentMap().set(fieldKey,value);
  const id=scopeKey+":"+fieldKey;
  const old=timers.get(id);if(old)clearTimeout(old);
  const payload=JSON.stringify({fieldKey,value});
  // One queue per field avoids out-of-order saves. Bind the request to the
  // document's period and actual student, not localStorage identity.
  timers.set(id,setTimeout(()=>{
    timers.delete(id);
    pending++;status();
    void enqueue(id,async()=>{
      try{
        const response=await periodFetch("/api/planner",{method:"PUT",headers:{"Content-Type":"application/json"},body:payload,keepalive:payload.length<60000});
        if(!response.ok)throw new Error("Save rejected");
      }catch{failed=true}
      finally{pending--;status()}
    });
  },200));
  status();
  window.dispatchEvent(new Event("mars-planner-storage-changed"));
}
const queues=new Map<string,Promise<void>>();
function enqueue(id:string,task:()=>Promise<void>){
  const next=(queues.get(id)??Promise.resolve()).then(task);
  queues.set(id,next);
  void next.finally(()=>{if(queues.get(id)===next)queues.delete(id)});
  return next;
}
export function pendingPlannerSaves(){return !!(pending||timers.size||failed)}
export function cacheAttachment(id:string,image:string,caption:string){
  const map=currentMap();
  map.set("mars-planner-attachment:"+id+":image",image?"1":"");
  map.set("mars-planner-attachment:"+id+":caption",caption);
}
export async function loadPlannerData(){
  const key=scope();
  if(!key)return;
  loaded.delete(key);
  const kind=roleKind();
  const target=new URLSearchParams(location.search).get("student");
  if(kind==="admin"||kind==="staff"&&!target)return;
  const url=kind==="staff"?"/api/staff/planner?student="+encodeURIComponent(target!):"/api/planner";
  const result=await periodFetch(url);
  const body=await result.json();
  if(!result.ok||!body.ok||!Array.isArray(body.entries))throw new Error("Не удалось загрузить ответы");
  if(scope()!==key)return;
  const map=new Map<string,string>();
  for(const entry of body.entries)if(typeof entry.field_key==="string"&&typeof entry.value==="string")map.set(entry.field_key,entry.value);
  for(const item of body.attachments??[]){
    if(typeof item.attachment_key==="string"){
      map.set("mars-planner-attachment:"+item.attachment_key+":image",item.has_image?"1":"");
      map.set("mars-planner-attachment:"+item.attachment_key+":caption",item.caption||"");
    }
  }
  data.set(key,map);loaded.add(key);
  document.documentElement.dataset.marsPlannerReady="1";
  window.dispatchEvent(new Event("mars-server-data-loaded"));
}
export function usePlannerField(key:string){
  const [value,setValue]=useState("");
  const [ready,setReady]=useState(false);
  useEffect(()=>{
    const refresh=()=>{setValue(readPlannerValue(key)||"");setReady(plannerReady())};
    refresh();window.addEventListener("mars-server-data-loaded",refresh);
    return()=>window.removeEventListener("mars-server-data-loaded",refresh);
  },[key]);
  const readOnly=!ready||plannerReadOnly();
  return [value,(next:string)=>{if(!readOnly){setValue(next);writePlannerValue(key,next)}},readOnly] as const;
}
