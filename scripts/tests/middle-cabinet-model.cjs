const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const file=path.resolve(__dirname,"../../app/lib/middle-planner-map.ts");
let model;
try { model=require(file); }
catch(e) {
 const ts=require("typescript");
 const m={exports:{}};
 new Function("module","exports",ts.transpileModule(fs.readFileSync(file,"utf8"),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
 }).outputText)(m,m.exports);
 model=m.exports;
}
const {middleItems,middleHref,middleStatuses,routeModel}=model;
assert.equal(middleItems.length,38);
assert.deepEqual(middleItems.map(x=>x.n),Array.from({length:38},(_,k)=>k+1));
for(const [n,path] of [[1,"book"],[12,"book"],[13,"book-next"],[16,"book-next2"],[19,"book-next3"],[22,"book-next4"],[25,"book-next5"],[28,"book-next6"],[31,"book-next7"],[34,"book-next8"],[37,"book-next9"],[38,"book-next9"]])assert.equal(middleHref(n),"/"+path+"?page="+n+"&mode=student");
const state=middleStatuses([
 {field_key:"mars-book-p1-a",value:"long answer for test"},
 {field_key:"mars-book-p1-b",value:"another substantial answer"},
 {field_key:"mars-book-p2-a",value:"short"},
 {field_key:"mars-senior-p3-a",value:"should never be counted"},
 {field_key:"mars-book-p39-a",value:"out of range"},
 {field_key:"mars-book-p4-a",value:" "}
],[
 {attachment_key:"middle-p2-test",has_image:true,caption:""},
 {attachment_key:"middle-p5-test",has_image:true,caption:"a substantial caption"},
 {attachment_key:"senior-p4-test",has_image:true,caption:"do not count"}
]);
assert.equal(state[1],"done");assert.equal(state[2],"progress");assert.equal(state[3],"empty");assert.equal(state[4],"empty");assert.equal(state[5],"done");
const a=(page,visible=true,start="")=>({page,week:"",start,end:"",visible});
const result=routeModel([1,2,3,4,5,8],[a(1),a(2),a(3,false),a(4,true,"2027-01-15"),a(5),a(8,false),a(9)],state,"2027-01-01");
assert.deepEqual(result.visible.map(p=>p.n),[1,2,4,5]);
assert.deepEqual(result.open.map(p=>p.n),[1,2,5]);
assert.equal(result.current.n,2);assert.equal(result.done,2);assert.equal(result.percent,67);assert.equal(result.future,1);
const empty=routeModel([],Array.from({length:38},(_,i)=>a(i+1,false)),state);
assert.equal(empty.current,null);assert.equal(empty.percent,0);assert.equal(empty.visible.length,0);
console.log("MIDDLE_MODEL_PASS: 38 original routes; real answer/attachment statuses; hidden/future/empty access");
