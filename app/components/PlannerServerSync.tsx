"use client";
import {useEffect} from "react";
import {usePathname} from "next/navigation";
import {loadPlannerData,pendingPlannerSaves} from "../lib/planner-client";
export default function PlannerServerSync(){
  const pathname=usePathname();
  useEffect(()=>{
    const planner=pathname.startsWith("/book")||pathname.startsWith("/senior/unique")||pathname==="/senior"||pathname==="/student"||pathname==="/senior/cabinet-preview";
    if(!planner)return;
    document.documentElement.dataset.marsPlannerReady="0";
    window.dispatchEvent(new CustomEvent("mars-save-state",{detail:"loading"}));
    void loadPlannerData().then(()=>window.dispatchEvent(new CustomEvent("mars-save-state",{detail:"idle"}))).catch(()=>{document.documentElement.dataset.marsPlannerReady="error";window.dispatchEvent(new CustomEvent("mars-save-state",{detail:"error"}))});
    const beforeUnload=(event:BeforeUnloadEvent)=>{if(pendingPlannerSaves()){event.preventDefault();event.returnValue=""}};
    window.addEventListener("beforeunload",beforeUnload);
    return()=>window.removeEventListener("beforeunload",beforeUnload);
  },[pathname]);
  return null;
}
