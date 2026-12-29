"use client";
import {usePathname} from "next/navigation";
import {initializePeriod,periodLabel,type PeriodContext} from "../lib/period-client";

export default function PeriodRuntime({context,children}:{context:PeriodContext|null;children:React.ReactNode}){
  initializePeriod(context);
  const pathname=usePathname();
  const cabinet=pathname==="/student"||pathname==="/senior"||pathname==="/senior/cabinet-preview"||pathname==="/teacher"||pathname==="/methodist"||pathname==="/admin";
  const role=pathname.startsWith("/admin")?"admin":pathname.startsWith("/teacher")||pathname.startsWith("/methodist")?"staff":"student";
  return <>
    {cabinet&&context?.actors[role]&&<nav aria-label="Учебный период" className={"mars-period-strip"+(role==="admin"?" mars-period-strip-admin":"")}>
      <span className="mars-period-label">{periodLabel(context.period)}</span>
      <a href={"/archive?role="+role}>Архив планёрок</a>
      {role==="admin"&&<a href="/admin/periods">Учебные периоды</a>}
    </nav>}
    {children}
  </>;
}
