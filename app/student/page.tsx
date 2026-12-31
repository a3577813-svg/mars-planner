import MiddleCabinet from "./MiddleCabinet";

export default function StudentPage({searchParams}:{searchParams?:{view?:string|string[]}}){
 return <MiddleCabinet view={searchParams?.view==="planner"?"planner":"home"}/>;
}
