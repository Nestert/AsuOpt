/** Synthetic-only sequential TS -> Go -> TS rehearsal. No live data or service configuration. */
const fs=require('fs'),path=require('path'),os=require('os'),assert=require('assert/strict'),crypto=require('crypto');
const {execFileSync}=require('child_process');
const {seed,modules,start,stop,secret}=require('./go_board_compare.cjs');
const root=path.resolve(__dirname,'..');
const worker=path.join(root,'server/src/workers/render_pdf_page.py');
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
const manifest=dir=>Object.fromEntries(fs.readdirSync(dir,{recursive:true,withFileTypes:true}).filter(x=>x.isFile()).map(x=>{const f=path.join(x.parentPath||x.path,x.name);return [path.relative(dir,f),digest(fs.readFileSync(f))]}).sort(([a],[b])=>a.localeCompare(b)));
const snapshotCode=`import sqlite3,sys,pathlib,hashlib
src,dst=map(pathlib.Path,sys.argv[1:])
assert src.parent==dst.parent and src.name=='server'
assert (src/'.asuopt-synthetic-fixture').read_text()=='AsuOpt synthetic Go benchmark\\n'
with sqlite3.connect((src/'database.sqlite').as_uri()+'?mode=ro',uri=True) as a,sqlite3.connect(dst/'database.sqlite') as b:
 a.backup(b)
 assert b.execute('pragma integrity_check').fetchone()==('ok',)
 assert hashlib.sha256('\\n'.join(a.iterdump()).encode()).digest()==hashlib.sha256('\\n'.join(b.iterdump()).encode()).digest()
`;
function snapshot(src,dst){
 assert(!fs.existsSync(dst));fs.mkdirSync(dst);
 execFileSync('python3',['-c',snapshotCode,src,dst]);
 fs.cpSync(path.join(src,'uploads'),path.join(dst,'uploads'),{recursive:true});
 assert.deepEqual(manifest(path.join(src,'uploads')),manifest(path.join(dst,'uploads')));
 return {db:digest(fs.readFileSync(path.join(dst,'database.sqlite'))),files:manifest(path.join(dst,'uploads'))};
}
async function shutdown(s){await stop(s);assert(s.child.exitCode!==null||s.child.signalCode!==null,'backend must stop before snapshot or restart')}
async function main(){
 const binary=path.resolve(process.argv[2]||'backend-go/asuopt-go');
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'asuopt-rollback-')),server=path.join(tmp,'server');
 let svc;
 try{
  fs.mkdirSync(server);fs.cpSync(path.join(root,'server/dist'),path.join(server,'dist'),{recursive:true});
  fs.symlinkSync(path.join(root,'server/node_modules'),path.join(server,'node_modules'),'dir');
  fs.mkdirSync(path.join(server,'src/workers'),{recursive:true});fs.copyFileSync(worker,path.join(server,'src/workers/render_pdf_page.py'));
  const fixture=await seed(server,1,{projectsFixture:true}),jwt=modules(server).req('jsonwebtoken');
  const token=id=>jwt.sign({id},secret,{expiresIn:'24h'});
  const ts=()=>start(process.execPath,[path.join(__dirname,'go_board_compare.cjs'),'--serve-ts',server],{});
  const go=()=>start(binary,['--db',path.join(server,'database.sqlite'),'--write-fixture','--pdf-worker',worker],{ASUOPT_GO_JWT_SECRET:secret});
  const req=async(method,url,id,body,status=200)=>{const form=body instanceof FormData;const r=await fetch(svc.url+url,{method,headers:{Authorization:'Bearer '+token(id),...(body&&!form?{'Content-Type':'application/json'}:{})},body:body?(form?body:JSON.stringify(body)):undefined});assert.equal(r.status,status,method+' '+url+': '+await r.clone().text());return r.json()};
  const pdfA=fs.readFileSync(path.join(server,'uploads/documents/synthetic-1.pdf')),pdfB=fs.readFileSync(path.join(server,'uploads/documents/synthetic-2.pdf'));
  assert.notEqual(digest(pdfA),digest(pdfB));
  const pdfDownload=async(doc,v,expected)=>{const r=await fetch(svc.url+'/api/documents/'+doc+'/versions/'+v+'/download',{headers:{Authorization:'Bearer '+token(1)}});assert.equal(r.status,200);assert.equal(digest(Buffer.from(await r.arrayBuffer())),digest(expected))};
  const rootRoute='/api/documents';
  svc=await ts();
  const form=new FormData();form.append('projectId',String(fixture.projectId));form.append('name','Rollback fixture drawing');form.append('file',new Blob([pdfA],{type:'application/pdf'}),'REV-A.pdf');
  const doc=await req('POST',rootRoute,1,form,201),a=doc.latestVersion.id;
  await pdfDownload(doc.id,a,pdfA);
  await shutdown(svc);svc=null;
  const prePath=path.join(tmp,'before'),pre=snapshot(server,prePath);
  svc=await go();
  const update=new FormData();update.append('changeComment','Go revision B');update.append('file',new Blob([pdfB],{type:'application/pdf'}),'REV-B.pdf');
  const b=await req('POST',rootRoute+'/'+doc.id+'/versions',1,update,201);
  assert.equal(b.versionNumber,2);
  assert.ok(b.comparisonId);let compared=false;
  for(let i=0;i<100;i++){const c=await req('GET',rootRoute+'/'+doc.id+'/comparisons/'+b.comparisonId,1);if(c.status==='DONE'){compared=true;break}assert.notEqual(c.status,'FAILED');await new Promise(resolve=>setTimeout(resolve,100))}
  assert(compared,'comparison must finish before stopping Go');
  const route=rootRoute+'/'+doc.id+'/versions/'+b.id;
  const review=await req('PUT',route+'/review',1,{revisionLabel:'B',dueDate:'2099-01-01',executorIds:[1],reviewerIds:[3],status:'in_review'});
  assert.equal(review.status,'in_review');
  const marker=await req('POST',route+'/pages/1/annotations',3,{shape:'rectangle',points:[{x:.1,y:.2},{x:.3,y:.4}],comment:'Go retained remark'},201);
  await pdfDownload(doc.id,a,pdfA);await pdfDownload(doc.id,b.id,pdfB);
  await shutdown(svc);svc=null;
  const postPath=path.join(tmp,'after'),post=snapshot(server,postPath);
  assert.notEqual(post.db,pre.db);assert.notDeepEqual(post.files,pre.files);
  // Roll back the binary, NOT the database: new Go writes must survive.
  svc=await ts();
  const versions=await req('GET',rootRoute+'/'+doc.id+'/versions',1);
  assert(versions.some(v=>v.id===a)&&versions.some(v=>v.id===b.id),'both revisions survive');
  assert.equal((await req('GET',route+'/review',1)).status,'in_review');
  const marks=await req('GET',route+'/pages/1/annotations',3);assert(marks.some(m=>m.id===marker.id&&m.comment==='Go retained remark'));
  await pdfDownload(doc.id,a,pdfA);await pdfDownload(doc.id,b.id,pdfB);
  await shutdown(svc);svc=null;
  // Both recovery snapshots stay immutable, and the post-write backup contains the new file(s).
  for(const [p,s] of [[prePath,pre],[postPath,post]]){assert.equal(digest(fs.readFileSync(path.join(p,'database.sqlite'))),s.db);assert.deepEqual(manifest(path.join(p,'uploads')),s.files)}
  console.log('GO_ROLLBACK_REHEARSAL_PASS=sequential TS/Go/TS, revision B, annotation, PDF hashes, separate verified before/after snapshots; synthetic only');
 }finally{if(svc)await stop(svc);fs.rmSync(tmp,{recursive:true,force:true})}
}
main().catch(e=>{console.error(e);process.exitCode=1});
