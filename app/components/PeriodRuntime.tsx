"use client";
import {usePathname} from "next/navigation";
import {initializePeriod,periodLabel,roleKind,type PeriodContext} from "../lib/period-client";
export default function PeriodRuntime({context,children}:{context:PeriodContext|null;children:React.ReactNode}){
  initializePeriod(context);
  const pathname=usePathname();
  const cabinet=pathname==="/student"||pathname==="/senior"||pathname==="/senior/cabinet-preview"||pathname==="/teacher"||pathname==="/methodist"||pathname==="/admin";
  const role=pathname.startsWith("/admin")?"admin":pathname.startsWith("/teacher")||pathname.startsWith("/methodist")?"staff":"student";
  return <>
    {cabinet&&context?.actors[role]&&<aside style={{display:"flex",gap:16,flexWrap:"wrap",justifyContent:"center",alignItems:"center",background:"#eee9fb",padding:"9px 16px",color:"#402181",font:"600 13px Arial,sans-serif"}}>
      <span>{periodLabel(context.period)}</span><a href={"/archive?role="+role} style={{color:"#5027a1"}}>Архив планёрок</a>
      {role==="admin"&&<a href="/admin/periods" style={{color:"#5027a1"}}>Учебные периоды</a>}
    </aside>}
    {children}
  </>;
}
