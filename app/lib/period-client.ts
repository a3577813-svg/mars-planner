"use client";
export type PeriodContext={period:{id:string;start_year:number;semester:number};actors:{student:string|null;staff:string|null;admin:string|null}};
let context:PeriodContext|null=null;

// Bound to the initial authenticated HTML, never refreshed from a newer
// semester in a background request. A full reload is required after rollover.
export function initializePeriod(value:PeriodContext|null){
  if(typeof window!=="undefined"&&context===null&&value)context=value;
}
export function clientPeriod(){return context}
export function roleKind(){
  if(typeof window==="undefined")return "student";
  const p=location.pathname,q=new URLSearchParams(location.search);
  if(p.startsWith("/admin")||q.get("mode")==="admin-edit"||(p.startsWith("/archive")&&q.get("role")==="admin"))return "admin";
  if(p.startsWith("/teacher")||p.startsWith("/methodist")||["teacher","methodist"].includes(q.get("mode")||"")||(p.startsWith("/archive")&&q.get("role")==="staff"))return "staff";
  return "student";
}
export function periodFetch(input:RequestInfo|URL,init:RequestInit={}){
  const headers=new Headers(init.headers);
  const c=context;
  if(c){
    headers.set("x-mars-period",c.period.id);
    const actor=c.actors[roleKind()];
    if(actor)headers.set("x-mars-actor",actor);
  }
  return fetch(input,{...init,headers,cache:"no-store",credentials:"include"});
}
export function periodLabel(p:{start_year:number;semester:number}){
  return p.start_year+"/"+(p.start_year+1)+" · "+(p.semester===1?"I":"II")+" полугодие";
}
