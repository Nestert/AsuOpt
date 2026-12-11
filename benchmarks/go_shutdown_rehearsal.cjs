/** Graceful termination rehearsal; exclusively a freshly seeded synthetic database. */
const fs=require('fs'),path=require('path'),os=require('os'),assert=require('assert/strict'),crypto=require('crypto');
const {execFileSync}=require('child_process');
const {seed,modules,start,stop,secret}=require('./go_board_compare.cjs');
const root=path.resolve(__dirname,'..');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const query=`import sqlite3,sys,json
c=sqlite3.connect(sys.argv[1])
print(json.dumps(c.execute("SELECT id,status,report_text,report_json,warnings,started_at,finished_at FROM document_comparisons ORDER BY id").fetchall()))
c.close()`;
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function waitFor(fn,ms=10000){const deadline=Date.now()+ms;while(Date.now()<deadline){if(fn())return;await delay(25)}throw Error('worker did not start')}
async function main(){
 const binary=path.resolve(process.argv[2]||'backend-go/asuopt-go'),tmp=fs.mkdtempSync(path.join(os.tmpdir(),'asuopt-graceful-')),server=path.join(tmp,'server'),wr=path.join(tmp,'worker');
 let svc;
 try{
  fs.mkdirSync(server);fs.mkdirSync(wr);fs.cpSync(path.join(root,'server/dist'),path.join(server,'dist'),{recursive:true});fs.symlinkSync(path.join(root,'server/node_modules'),path.join(server,'node_modules'),'dir');
  await seed(server,1,{projectsFixture:true});
  const token=modules(server).req('jsonwebtoken').sign({id:1},secret,{expiresIn:'24h'}),db=path.join(server,'database.sqlite'),marker=path.join(wr,'started'),release=path.join(wr,'release');
  const source=path.join(root,'server/src/workers/extract_pdf_text.py');
  fs.writeFileSync(path.join(wr,'extract_pdf_text.py'),`import pathlib,time,runpy
pathlib.Path(${JSON.stringify(marker)}).write_text("started")
deadline=time.monotonic()+15
while not pathlib.Path(${JSON.stringify(release)}).exists():
    if time.monotonic()>deadline: raise RuntimeError("test release missing")
    time.sleep(0.025)
runpy.run_path(${JSON.stringify(source)},run_name="__main__")
`);
  fs.copyFileSync(path.join(root,'server/src/workers/render_pdf_page.py'),path.join(wr,'render_pdf_page.py'));
  const rows=()=>JSON.parse(execFileSync('python3',['-c',query,db],{encoding:'utf8'}));
  const before=rows(),upload=path.join(server,'uploads/documents'),original=Object.fromEntries(fs.readdirSync(upload).map(f=>[f,hash(fs.readFileSync(path.join(upload,f)))]));
  assert.deepEqual(before.map(v=>v[1]),['DONE','FAILED','PENDING']);
  svc=await start(binary,['--db',db,'--write-fixture','--pdf-worker',path.join(wr,'render_pdf_page.py')],{ASUOPT_GO_JWT_SECRET:secret});
  const payload=fs.readFileSync(path.join(upload,'synthetic-1.pdf')),form=new FormData();
  form.append('file',new Blob([payload],{type:'application/pdf'}),'new-revision.pdf');
  const response=await fetch(svc.url+'/api/documents/1/versions',{method:'POST',headers:{Authorization:'Bearer '+token},body:form});
  const raw=await response.text();assert.equal(response.status,201,raw);const result=JSON.parse(raw);
  assert.equal(result.comparisonStatus,'PENDING');
  await waitFor(()=>fs.existsSync(marker));
  assert.equal(rows().find(v=>v[0]===result.comparisonId)[1],'RUNNING');
  const exited=new Promise((resolve,reject)=>{const timeout=setTimeout(()=>reject(Error('graceful termination timed out')),20000);svc.child.once('exit',(code,signal)=>{clearTimeout(timeout);resolve({code,signal})})});
  assert.ok(svc.child.kill('SIGTERM'));await delay(150);
  const survived=svc.child.exitCode===null&&svc.child.signalCode===null;
  fs.writeFileSync(release,'release');
  const outcome=await exited;svc=null;assert.ok(survived,'process exited while comparison remained blocked');assert.deepEqual(outcome,{code:0,signal:null});
  const after=rows();assert.deepEqual(after.slice(0,before.length),before,'existing terminal and pending records unchanged');
  const job=after.find(r=>r[0]===result.comparisonId);assert.equal(job[1],'DONE');assert.ok(JSON.parse(job[3]).changedPages>=1);assert.ok(job[6]);
  for(const [f,d] of Object.entries(original))assert.equal(hash(fs.readFileSync(path.join(upload,f))),d);
  assert.equal(hash(fs.readFileSync(path.join(upload,'1','v4_new-revision.pdf'))),hash(payload));
  assert.equal(execFileSync('python3',['-c','import sqlite3,sys;c=sqlite3.connect(sys.argv[1]);print(c.execute("PRAGMA integrity_check").fetchone()[0]);c.close()',db],{encoding:'utf8'}).trim(),'ok');
  console.log('GO_GRACEFUL_SHUTDOWN_PASS: active comparison drained on SIGTERM, clean exit, old rows and PDFs unchanged, SQLite integrity ok');
 } finally {if(svc)await stop(svc); fs.rmSync(tmp,{recursive:true,force:true})}
}
main().catch(e=>{console.error(e);process.exitCode=1});
