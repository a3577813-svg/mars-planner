"use client";

import {useEffect} from "react";
import {clientPeriod} from "../lib/period-client";
import { loginDisplayCookie, loginPaths, type LoginRole } from "../lib/login-display";

type Role=LoginRole;

const homeFor=(role:Role)=>role==="student7"?"/student":role==="student8"?"/senior/cabinet-preview":`/${role}`;

function allowed(role:Role,path:string,search:string){
  const params=new URLSearchParams(search);
  const teacherMode=params.get("mode")==="teacher";
  const adminEditMode=params.get("mode")==="admin-edit";
  const senior=params.get("senior")==="1";
  if(path==="/")return true;
  if(path==="/archive")return true;
  if(path==="/senior/cabinet-preview")return true;
  if(role==="admin")return path.startsWith("/admin")||(path.startsWith("/book")&&adminEditMode)||(path.startsWith("/senior/unique")&&adminEditMode);
  if(role==="methodist")return path.startsWith("/methodist")||((path.startsWith("/book")||path.startsWith("/senior/unique"))&&params.get("mode")==="methodist");
  if(role==="teacher")return path.startsWith("/teacher")||(path.startsWith("/book")&&teacherMode)||(path.startsWith("/senior/unique")&&teacherMode);
  if(role==="student7")return path==="/student"||(path.startsWith("/book")&&!senior&&!teacherMode&&!adminEditMode);
  if(role==="student8")return path==="/senior"||path.startsWith("/senior/unique")||(path.startsWith("/book")&&senior&&!teacherMode&&!adminEditMode);
  return false;
}

function clearAccountOnLogout(event: MouseEvent) {
  const link = event.target instanceof Element ? event.target.closest('a[href="/"]') : null;
  if (link?.textContent?.trim().toLowerCase().includes("выйти")) {
    localStorage.removeItem("mars-active-account");
    localStorage.removeItem("mars-student-id");
  }
}

function restoreLoginDisplay() {
  const prefix = loginDisplayCookie + "=";
  const entry = document.cookie.split("; ").find(item => item.startsWith(prefix));
  if (!entry) return;
  let context;
  try { context = JSON.parse(decodeURIComponent(entry.slice(prefix.length))); } catch { return; }
  if (!context || !Object.prototype.hasOwnProperty.call(loginPaths, context.role)) return;
  if (location.pathname !== loginPaths[context.role as Role]) return;
  if (typeof context.studentId === "string") localStorage.setItem("mars-student-id", context.studentId);
  else localStorage.removeItem("mars-student-id");
  localStorage.setItem("mars-active-account", context.role);
  document.cookie = prefix + "; Path=/; Max-Age=0; SameSite=Strict" + (location.protocol === "https:" ? "; Secure" : "");
}

export default function RoleAccessControl(){
  useEffect(()=>{
    const guard=()=>{
      if(location.pathname==="/")return;
      let role: Role | null;
      try {
        restoreLoginDisplay();
        role = localStorage.getItem("mars-active-account") as Role | null;
        const actor=clientPeriod()?.actors.student;
        if(actor&&(role==="student7"||role==="student8")){
          role=actor.endsWith(":senior")?"student8":"student7";
          localStorage.setItem("mars-active-account",role);
        }
      } catch {
        location.replace("/?error=storage");
        return;
      }
      if(!role){location.replace("/");return}
      if(!allowed(role,location.pathname,location.search))location.replace(homeFor(role));
    };

    guard();
    document.addEventListener("click", clearAccountOnLogout, true);
    return () => document.removeEventListener("click", clearAccountOnLogout, true);
  },[]);
  return null;
}
