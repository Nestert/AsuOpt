/** No live data: recover interrupted comparisons on a stopped synthetic copy. */
const fs=require('fs'),path=require('path'),os=require('os'),assert=require('assert/strict'),crypto=require('crypto');
const {execFileSync}=require('child_process');
const {seed,start,stop,secret}=require('./go_board_compare.cjs');
const root=path.resolve(__dirname,'..'), worker=path.join(root,'server/src/workers/render_pdf_page.py');
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
const rowsCode=`import sqlite3,sys,json
c=sqlite3.connect(sys.argv[1])
columns="id,status,report_text,report_json,warnings,started_at,finished_at"
print(json.dumps(c.execute("SELECT "+columns+" FROM document_comparisons ORDER BY id").fetchall()))
c.close()
`;
const seedInterrupted=`import sqlite3,sys
c=sqlite3.connect(sys.argv[1])
c.execute("INSERT INTO document_comparisons(document_id,base_version_id,target_version_id,status,created_at,started_at) VALUES(1,1,2,'RUNNING','2026-01-01','2026-01-01')")
c.commit();c.close()
`;
async function main(){
 const binary=path.resolve(process.argv[2]||'backend-go/asuopt-go'),tmp=fs.mkdtempSync(path.join(os.tmpdir(),'asuopt-recover-')),server=path.join(tmp,'server');
 let svc;
 try{
  fs.mkdirSync(server);fs.cpSync(path.join(root,'server/dist'),path.join(server,'dist'),{recursive:true});fs.symlinkSync(path.join(root,'server/node_modules'),path.join(server,'node_modules'),'dir');
  await seed(server,1,{projectsFixture:true});
  const db=path.join(server,'database.sqlite');
  execFileSync('python3',['-c',seedInterrupted,db]);
  const rows=()=>JSON.parse(execFileSync('python3',['-c',rowsCode,db],{encoding:'utf8'}));
  const manifest=()=>Object.fromEntries(fs.readdirSync(path.join(server,'uploads/documents')).sort().map(f=>[f,digest(fs.readFileSync(path.join(server,'uploads/documents',f)))]));
  const before=rows(),files=manifest();
  assert.deepEqual(before.map(r=>r[1]),['DONE','FAILED','PENDING','RUNNING']);
  svc=await start(binary,['--db',db,'--write-fixture','--pdf-worker',worker],{ASUOPT_GO_JWT_SECRET:secret});
  await stop(svc);svc=null;
  assert.deepEqual(rows(),before,'ordinary startup does not resolve the interrupted fixture');
  const recover=()=>{
   const output=execFileSync(binary,['--db',db,'--write-fixture','--pdf-worker',worker,'--recover-fixture-comparisons'],{env:{...process.env,ASUOPT_GO_JWT_SECRET:secret},encoding:'utf8',timeout:120000});
   assert.ok(!output.includes('READY '),'offline command must not start HTTP');
   return JSON.parse(output.split('RECOVERY_RESULT ')[1].trim());
  };
  assert.deepEqual(recover(),{found:2,done:2,failed:0,unresolved:[]});
  const after=rows();assert.deepEqual(after.slice(0,2),before.slice(0,2),'terminal reports must remain untouched');
  for(const r of after.slice(2)){assert.equal(r[1],'DONE');assert.ok(JSON.parse(r[3]).changedPages>=1);assert.ok(r[6])}
  assert.deepEqual(recover(),{found:0,done:0,failed:0,unresolved:[]});
  assert.deepEqual(rows(),after);assert.deepEqual(manifest(),files);
  console.log('GO_FIXTURE_RECOVERY_PASS: stopped synthetic copy, PENDING/RUNNING recovered, finished records and PDFs unchanged, second run no-op, no HTTP');
 }finally{if(svc)await stop(svc);fs.rmSync(tmp,{recursive:true,force:true})}
}
main().catch(e=>{console.error(e);process.exitCode=1});
