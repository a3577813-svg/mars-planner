const {PGlite}=require('@electric-sql/pglite');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const ts=require('typescript');
const {AsyncLocalStorage}=require('node:async_hooks');
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText,f);
const read=f=>fs.readFileSync(path.join(__dirname,f),'utf8');

(async()=>{
 const pg=new PGlite();
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mars-test-'));
 const pdf=path.join(dir,'test.pdf');fs.writeFileSync(pdf,'%PDF-test');
 try{
  await pg.exec(read('legacy-fixture.sql'));
  await pg.query("INSERT INTO planner_submissions(student_id,planner_type,status,pdf_path) VALUES('TEST1','middle','submitted',$1),('TEST2','senior','submitted',$1)",[pdf]);
  await pg.exec(read('../004_planner_periods.sql'));
  const sql=(q,args)=>pg.query(q,args);
  const old='2026-2027-s1',next='2026-2027-s2';
  assert.equal((await sql("SELECT value FROM planner_entries WHERE period_id=$1",[old])).rows[0].value,'first semester');
  assert.equal((await sql("SELECT COUNT(*)::int AS n FROM planner_period_students")).rows[0].n,2);
  await assert.rejects(sql("UPDATE planner_entries SET value='stale'"));
  // Execute the actual rollover service against the fixture, using its same
  // transaction interface, without importing Next request cookies.
  const store=new AsyncLocalStorage();
  const fakeDb={db:{query:sql},periodTransactions:store};
  const dbPath=path.resolve(__dirname,'../../app/lib/db.ts'),serverPath=path.resolve(__dirname,'../../app/lib/period-server.ts');
  require.cache[dbPath]={id:dbPath,filename:dbPath,loaded:true,exports:fakeDb};
  require.cache[serverPath]={id:serverPath,filename:serverPath,loaded:true,exports:{currentPeriodId:()=>store.getStore().periodId}};
  const {rollover,rolloverPreview}=require('../../app/lib/period-rollover.ts');
  async function activate(expected,changes=[]){
   await pg.exec('BEGIN');
   try{
    await sql("SELECT set_config('mars.request_period',$1,true),set_config('mars.write_period',$1,true)",[expected]);
    const v=await store.run({periodId:expected},()=>rollover(expected,changes));
    await pg.exec('COMMIT');return v;
   }catch(e){await pg.exec('ROLLBACK');throw e}
  }
  await assert.rejects(activate(old,[{student_id:'TEST1',planner_type:'senior',grade:8}]));
  assert.equal((await sql('SELECT active_period_id FROM planner_period_state')).rows[0].active_period_id,old);
  assert.equal(await activate(old),next);
  assert.equal((await sql('SELECT active_period_id FROM planner_period_state')).rows[0].active_period_id,next);
  for(const tbl of ['planner_entries','planner_attachments','planner_submissions','tutor_comments','tutor_spread_reviews']){
   assert.ok((await sql('SELECT count(*)::int AS n FROM '+tbl+' WHERE period_id=$1',[old])).rows[0].n>0);
   assert.equal((await sql('SELECT count(*)::int AS n FROM '+tbl+' WHERE period_id=$1',[next])).rows[0].n,0);
  }
  assert.equal((await sql('SELECT count(*)::int AS n FROM spread_assignments WHERE period_id=$1 AND NOT visible',[next])).rows[0].n,83);
  assert.equal((await sql('SELECT count(*)::int AS n FROM student_planner_access WHERE period_id=$1 AND cardinality(allowed_pages)=0',[next])).rows[0].n,2);
  assert.equal((await sql('SELECT count(*)::int AS n FROM staff_student_assignments WHERE period_id=$1',[next])).rows[0].n,2);
  assert.equal((await sql('SELECT count(*)::int AS n FROM calendar_events WHERE period_id=$1',[next])).rows[0].n,1);
  assert.equal((await sql('SELECT count(*)::int AS n FROM spread_text_overrides WHERE period_id=$1',[next])).rows[0].n,1);
  await assert.rejects(activate(next)); // no new semester PDFs
  await pg.exec('BEGIN');
  await sql("SELECT set_config('mars.request_period',$1,true),set_config('mars.write_period',$1,true)",[old]);
  await assert.rejects(sql("INSERT INTO planner_entries(student_id,planner_type,field_key,value) VALUES('TEST1','middle','mars-book-p1-test','stale')"));
  await pg.exec('ROLLBACK');
  await pg.exec('BEGIN');
  await sql("SELECT set_config('mars.request_period',$1,true),set_config('mars.write_period',$1,true)",[next]);
  await sql("INSERT INTO planner_entries(student_id,planner_type,field_key,value) VALUES('TEST1','middle','mars-book-p1-test','second semester') ON CONFLICT(period_id,student_id,planner_type,field_key) DO UPDATE SET value=EXCLUDED.value");
  await pg.exec('COMMIT');
  assert.deepEqual((await sql("SELECT value FROM planner_entries ORDER BY period_id")).rows.map(r=>r.value),['first semester','second semester']);
  await pg.exec('BEGIN');await sql("SELECT set_config('mars.request_period',$1,true),set_config('mars.write_period',$1,true)",[next]);
  await assert.rejects(sql("UPDATE planner_entries SET value='tampered' WHERE period_id=$1",[old]));
  await pg.exec('ROLLBACK');
  await assert.rejects(sql("TRUNCATE planner_entries"));
  const retained=(await sql("SELECT password_hash FROM users WHERE student_id='TEST1'")).rows[0];
  assert.equal(retained.password_hash,'synthetic');
  // Simulate second-semester closing and explicit move to senior in 2027/28.
  await pg.exec('BEGIN');await sql("SELECT set_config('mars.request_period',$1,true),set_config('mars.write_period',$1,true)",[next]);
  await sql("INSERT INTO planner_submissions(student_id,planner_type,status,pdf_path) VALUES('TEST1','middle','submitted',$1),('TEST2','senior','submitted',$1)",[pdf]);await pg.exec('COMMIT');
  const year=await activate(next,[{student_id:'TEST1',planner_type:'senior',grade:8}]);
  assert.equal(year,'2027-2028-s1');
  assert.equal((await sql("SELECT planner_type FROM users WHERE student_id='TEST1'")).rows[0].planner_type,'senior');
  assert.deepEqual((await sql("SELECT planner_type,grade FROM planner_period_students WHERE student_id='TEST1' ORDER BY period_id")).rows,[{planner_type:'middle',grade:null},{planner_type:'middle',grade:null},{planner_type:'senior',grade:8}]);
  console.log('PASS migration, rollover, empty period, snapshot, stale writes, archive protection, next-year promotion, unchanged credentials');
 }finally{await pg.close();fs.rmSync(dir,{recursive:true,force:true})}
})().catch(err=>{console.error(err);process.exitCode=1});
