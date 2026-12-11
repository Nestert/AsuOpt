/** Compare the real optimized TypeScript board and the isolated Go prototype.
 * Both use the same fresh synthetic disk database and localhost HTTP.
 * Run after server build and Go build. Never opens the user's database.
 */
const fs=require('fs'),os=require('os'),path=require('path'),assert=require('assert/strict');
const {performance}=require('perf_hooks'),{createRequire}=require('module'),{spawn,execFileSync}=require('child_process');
const root=path.resolve(__dirname,'..');
const secret='isolated-synthetic-go-benchmark-only-not-production';
const tsMode=process.argv[2]==='--serve-ts';
process.env.NODE_ENV='production';process.env.JWT_SECRET=secret;
function modules(server){
 const req=createRequire(path.join(server,'dist/server.js'));
 return {req,sequelize:req('./config/database').sequelize,initializeModels:req('./config/initializeModels').initializeModels,
  Project:req('./models/Project').Project,User:req('./models/User').User,Document:req('./models/Document').Document,DocumentVersion:req('./models/Document').DocumentVersion,DocumentComparison:req('./models/Document').DocumentComparison,
  DocumentReview:req('./models/DocumentReview').DocumentReview,DocumentReviewTiming:req('./models/DocumentReviewTiming').DocumentReviewTiming,
  DocumentAnnotation:req('./models/DocumentAnnotation').DocumentAnnotation,DocumentRemark:req('./models/DocumentRemark').DocumentRemark};
}
async function serveTS(server){
 const m=modules(server);await m.initializeModels();
 await m.sequelize.authenticate();
 const express=m.req('express');const app=express();app.use(express.json());const routes=m.req('./routes/documentRoutes').default;
 const {errorHandler,notFoundHandler}=m.req('./middleware/errorHandler');
 app.use('/api/auth',m.req('./routes/authRoutes').default);app.use('/api/projects',m.req('./routes/projectRoutes').default);app.use('/api/documents',routes);app.use('/api/devices',m.req('./routes/deviceRoutes').default);app.use('/api/device-references',m.req('./routes/deviceReferenceRoutes').default);app.use('/api/signals',m.req('./routes/signalRoutes').default);app.use('/api/kip',m.req('./routes/kipRoutes').default);app.use('/api/zra',m.req('./routes/zraRoutes').default);app.use('/api/device-type-signals',m.req('./routes/deviceTypeSignalRoutes').default);app.use('/api/database',m.req('./routes/databaseRoutes').default);app.use('/api/exports',m.req('./routes/exportRoutes').default);app.use('/api/import',m.req('./routes/importRoutes').default);app.use(notFoundHandler);app.use(errorHandler);
 const http=app.listen(0,'127.0.0.1',()=>console.log('READY http://127.0.0.1:'+http.address().port));
}
function stats(samples){const s=[...samples].sort((a,b)=>a-b);return {n:s.length,p50:+s[Math.ceil(s.length*.5)-1].toFixed(2),p95:+s[Math.ceil(s.length*.95)-1].toFixed(2),max:+s.at(-1).toFixed(2)}}
async function bulk(Model,rows){for(let i=0;i<rows.length;i+=500)await Model.bulkCreate(rows.slice(i,i+500));}
async function seed(server,n,options={}){
 const m=modules(server);const db=path.join(server,'database.sqlite');
 assert.equal(path.resolve(m.sequelize.options.storage),db);assert.equal(fs.existsSync(db),false);
 await m.initializeModels();
 // Reproduce the legacy SQLite DEFAULT 1 only in this synthetic fixture.
 // The original Go writer has no project_id argument on these four tables.
 for(const name of ['Kip','Zra','Signal','DeviceSignal']){
  const model=m.req('./models/'+name)[name];
  model.rawAttributes.projectId.defaultValue=1;
  model.refreshAttributes();
 }
 await m.sequelize.sync({force:true});
 const project=await m.Project.create({name:'Synthetic benchmark',code:'BENCH',status:'active'});
 await bulk(m.User,Array.from({length:20},(_,i)=>({id:i+1,username:'bench-user-'+(i+1),email:'bench-'+(i+1)+'@example.test',password:'synthetic-only',role:i+1===19?'admin':'user',isActive:i+1!==options.inactiveUser})));
 if(options.projectsFixture){
  const archived=await m.Project.create({name:'Archived synthetic',description:'Archive fixture',code:'ARCHIVE',status:'archived'});
  await m.Project.create({name:'Hidden template',code:'TEMPLATE',status:'template'});
  await m.Project.create({name:'Alpha project',description:'Search fixture',code:'ALPHA',status:'active'});
  await m.Project.create({name:'Default synthetic',code:'DEFAULT',status:'active'});
  const ActualDevice=m.req('./models/Device').Device;
  const attrs={systemCode:'SYS',equipmentCode:'PUMP',lineNumber:'L1',cabinetName:'CAB-1',deviceType:'Motor',description:'Synthetic fixture'};
  const parent=await ActualDevice.create({...attrs,deviceDesignation:'P-101',projectId:project.id,createdAt:new Date('2026-01-01T00:00:00Z')});
  await ActualDevice.create({...attrs,deviceDesignation:'P-101A',parentId:parent.id,projectId:project.id,createdAt:new Date('2026-01-02T00:00:00Z')});
  await ActualDevice.create({...attrs,deviceDesignation:'P-201',projectId:archived.id,createdAt:new Date('2026-01-03T00:00:00Z')});
  await ActualDevice.create({...attrs,deviceDesignation:'P-101A1',parentId:2,projectId:project.id,createdAt:new Date('2026-01-04T00:00:00Z')});
  await ActualDevice.create({...attrs,deviceDesignation:'P-101A2',parentId:4,projectId:project.id,createdAt:new Date('2026-01-05T00:00:00Z')});
  const Device=m.req('./models/DeviceReference').DeviceReference;
  const refArchive=await Device.create({projectId:archived.id,posDesignation:'XT-ARCHIVE',deviceType:'Synthetic'});
  await m.req('./models/Kip').Kip.create({projectId:archived.id,deviceReferenceId:refArchive.id,manufacturer:'Fixture',controlPoints:2});
  await m.req('./models/Zra').Zra.create({projectId:archived.id,deviceReferenceId:refArchive.id,valveType:'Fixture',fittingsCount:3});
  await Device.create({projectId:project.id,posDesignation:'P-101A',deviceType:'Synthetic'});
  await Device.create({projectId:project.id,posDesignation:'P-101A1',deviceType:'Synthetic',description:'Sensor fixture'});
  await Device.create({projectId:project.id,posDesignation:'P-101',deviceType:'Other',systemCode:'SYS'});
  const Signal=m.req('./models/Signal').Signal, DS=m.req('./models/DeviceSignal').DeviceSignal;
  await Signal.bulkCreate([{name:'Pressure',type:'AI',description:'Synthetic pressure',totalCount:3,voltage:'4-20mA'},{name:'Status',type:'DI',totalCount:2},{name:'Command',type:'DO',totalCount:5},{name:'Setpoint',type:'AO',totalCount:1}]);
  await DS.bulkCreate([{deviceId:1,signalId:1,count:2},{deviceId:2,signalId:2,count:3},{deviceId:2,signalId:1,count:1}]);
 }
 const docs=[],versions=[],reviews=[],timings=[],marks=[],remarks=[];
 const stamp=new Date(Date.now()-3600000).toISOString(),started=new Date(Date.now()-7200000);
 for(let i=1;i<=n;i++){
  docs.push({id:i,projectId:project.id,name:'Synthetic drawing '+String(i).padStart(6,'0'),createdBy:1});
  if(i%53===0)continue; // no file
  for(let v=1;v<=3;v++){
   const id=(i-1)*3+v;
   versions.push({id,documentId:i,versionNumber:v,filename:'synthetic-'+i+'.pdf',storagePath:options.projectsFixture&&i===1?'uploads/documents/synthetic-'+v+'.pdf':'unused',uploadedBy:1,fileSize:12345});
   const status=v<3?(i%7===0?'approved':'returned'):i%5===0?'approved':i%5===1?'draft':i%5===2?'returned':'in_review';
   const decisions=status==='draft'?[]:status==='returned'?[{reviewerId:3,decision:'returned',comment:'Fixture',decidedAt:stamp}]:status==='approved'?[3,4,5].map(reviewerId=>({reviewerId,decision:'approved',comment:'Fixture',decidedAt:stamp})):[{reviewerId:3,decision:'approved',comment:'Fixture',decidedAt:stamp}];
   if(!(v===3&&i%41===0)){
    reviews.push({versionId:id,revisionLabel:String(v),dueDate:i%2?'2000-01-01':'2099-01-01',executorIds:status==='draft'&&i%11===0?[]:[1,2],reviewerIds:[3,4,5],status,decisions});
    if(status!=='draft'&&i%25!==0)timings.push({versionId:id,startedAt:started});
   }
   for(let a=1;a<=2;a++){
    const aid=(id-1)*2+a;marks.push({id:aid,versionId:id,page:1,shape:'rectangle',points:[{x:.1,y:.2},{x:.3,y:.4}],comment:'Synthetic remark',authorId:3});
    if(aid%3!==0)remarks.push({annotationId:aid,assigneeId:1,status:aid%5===0?'awaiting_verification':aid%2?'open':'closed',history:[{action:'assigned',actorId:3,assigneeId:1,at:stamp}]});
   }
  }
 }
 await bulk(m.Document,docs);await bulk(m.DocumentVersion,versions);await bulk(m.DocumentReview,reviews);await bulk(m.DocumentReviewTiming,timings);await bulk(m.DocumentAnnotation,marks);await bulk(m.DocumentRemark,remarks);
 if(options.projectsFixture){
  const upload=path.join(server,'uploads/documents');fs.mkdirSync(upload,{recursive:true});
  execFileSync('python3',['-c','import fitz,sys,pathlib; root=pathlib.Path(sys.argv[1]);\nfor i in range(1,4):\n d=fitz.open(); p=d.new_page(width=2384,height=3370); p.insert_text((100,100),f"Synthetic revision {i}"); p=d.new_page(width=842,height=595); p.set_rotation(90); p.insert_text((40,40),"Sheet 2"); d.save(root/f"synthetic-{i}.pdf"); d.close()',upload]);
  await m.DocumentComparison.create({documentId:1,baseVersionId:1,targetVersionId:2,status:'DONE',reportText:'Synthetic comparison',reportJson:JSON.stringify({added:2}),warnings:JSON.stringify(['Synthetic warning'])});
  await m.DocumentComparison.create({documentId:1,baseVersionId:2,targetVersionId:3,status:'FAILED',reportJson:'legacy text',warnings:'legacy warning'});
  await m.DocumentComparison.create({documentId:1,baseVersionId:2,targetVersionId:3,status:'PENDING'});
 }
 await m.sequelize.query('CREATE INDEX IF NOT EXISTS idx_documents_project_id ON documents(project_id)');
 await m.sequelize.query('CREATE INDEX IF NOT EXISTS idx_document_versions_document_id ON document_versions(document_id)');
 const [sqlite]=await m.sequelize.query('SELECT sqlite_version() AS version');await m.sequelize.close();
 fs.writeFileSync(path.join(server,'.asuopt-synthetic-fixture'),'AsuOpt synthetic Go benchmark\n');
 return {projectId:project.id,nodeSqlite:sqlite[0].version,documents:docs.length,versions:versions.length,annotations:marks.length,remarks:remarks.length,bytes:fs.statSync(db).size,tokens:Array.from({length:20},(_,i)=>m.req('jsonwebtoken').sign({id:i+1},secret))};
}
function start(command,args,env){
 const child=spawn(command,args,{env:{...process.env,...env},stdio:['ignore','pipe','pipe']});let buffer='',errors='';
 return new Promise((resolve,reject)=>{
  const timeout=setTimeout(()=>{child.kill();reject(Error('server not ready: '+buffer+' '+errors))},30000);
  child.on('error',e=>{clearTimeout(timeout);reject(e)});
  child.stderr.on('data',d=>errors+=d.toString());
  child.stdout.on('data',d=>{buffer+=d.toString();const match=buffer.match(/READY (http:\/\/127\.0\.0\.1:\d+)/);if(match){clearTimeout(timeout);resolve({child,url:match[1],sqliteVersion:buffer.match(/SQLITE_VERSION ([^\s]+)/)?.[1],log:()=>errors});}});
  child.once('exit',(code)=>{clearTimeout(timeout);reject(Error('server exited '+code+' '+buffer+' '+errors))});
 });
}
async function stop(s){if(!s||s.child.exitCode!==null)return;await new Promise(resolve=>{s.child.once('exit',resolve);s.child.kill();setTimeout(resolve,3000).unref();});}
function proc(pid){
 const txt=fs.readFileSync('/proc/'+pid+'/stat','utf8'),fields=txt.slice(txt.lastIndexOf(')')+2).split(' ');
 const status=fs.readFileSync('/proc/'+pid+'/status','utf8');
 const rss=Number(status.match(/VmRSS:\s+(\d+)/)?.[1]||0),hwm=Number(status.match(/VmHWM:\s+(\d+)/)?.[1]||0);
 return {ticks:Number(fields[11])+Number(fields[12]),rssMiB:+(rss/1024).toFixed(1),peakMiB:+(hwm/1024).toFixed(1)};
}
async function call(s,query,token){
 const timer=performance.now();const r=await fetch(s.url+'/api/documents/control-board-page?'+query,{headers:{Authorization:'Bearer '+token}});
 const text=await r.text();assert.equal(r.status,200,s.log()+' '+text.slice(0,250));const json=JSON.parse(text);
 return {ms:performance.now()-timer,bytes:Buffer.byteLength(text),json};
}
function compare(a,b){
 const delta=Date.parse(b.asOf)-Date.parse(a.asOf);assert(Number.isFinite(delta));
 const x=structuredClone(a),y=structuredClone(b);delete x.asOf;delete y.asOf;
 for(let i=0;i<x.rows.length;i++){
  const r=x.rows[i],s=y.rows[i];assert(s);
  for(const key of ['stageElapsedMs','reviewElapsedMs','correctionElapsedMs']){
   const av=r[key],bv=s[key];
   if(av===null||bv===null)assert.equal(av,bv,key);
   else{const active=key==='stageElapsedMs'||(key==='reviewElapsedMs'&&r.status==='in_review')||(key==='correctionElapsedMs'&&r.correctionActive);
    assert(Math.abs((bv-av)-(active?delta:0))<=2,key+' time mismatch '+av+' '+bv+' '+delta);}
   delete r[key];delete s[key];
  }
 }
 assert.deepEqual(y,x);
}
async function main(){
 const n=Number(process.argv[2]||10000),goBinary=path.resolve(process.argv[3]||'experiments/go-control-board/board');
 assert([100,1000,10000].includes(n));assert(fs.existsSync(goBinary));
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'asuopt-go-bench-')),server=path.join(tmp,'server');fs.mkdirSync(server);
 fs.cpSync(path.join(root,'server/dist'),path.join(server,'dist'),{recursive:true});fs.symlinkSync(path.join(root,'server/node_modules'),path.join(server,'node_modules'),'dir');
 let ts,go1,go4;
 try{
  const fixture=await seed(server,n),base='projectId='+fixture.projectId+'&date=2026-12-05&pageSize=50';
  const goVersion=execFileSync('go',['version'],{encoding:'utf8'}).trim(),tickRate=Number(execFileSync('getconf',['CLK_TCK'],{encoding:'utf8'}));
  ts=await start(process.execPath,[__filename,'--serve-ts',server],{});
  const output={fixture:{...fixture,tokens:undefined},goVersion,node:process.version,cpu:os.cpus()[0]?.model,cpus:os.availableParallelism?.(),metrics:{},equivalence:{}};
  async function run(s,label){
   const before=proc(s.child.pid),seq=[],batch=[];let bytes=0;
   await call(s,base,fixture.tokens[0]);
   for(let i=0;i<10;i++){const r=await call(s,base,fixture.tokens[i%20]);seq.push(r.ms);bytes=r.bytes}
   for(let round=0;round<3;round++){const t=performance.now(),rs=await Promise.all(fixture.tokens.map(token=>call(s,base,token)));batch.push(...rs.map(r=>r.ms));if(round===0)output.metrics[label]={firstBatchMs:Math.round(performance.now()-t)}}
   const after=proc(s.child.pid);Object.assign(output.metrics[label],{seq:stats(seq),concurrent20:stats(batch),bytes,cpuMs:Math.round((after.ticks-before.ticks)*1000/tickRate),rssMiB:after.rssMiB,peakMiB:after.peakMiB});
  }
  async function parity(s,label){
   const checks=[['',0],['&page=2',0],['&page=999999',0],['&overdue=1',0],['&status=draft',0],['&status=in_review',0],['&status=returned',0],['&status=approved',0],['&mine=1',0],['&mine=1',2],['&mine=1',3],['&mine=1&overdue=1',2],['&page='+Math.max(1,Math.floor(n/100)),0],['&page='+Math.ceil(n/50),0]];
   for(const [suffix,user] of checks){const a=await call(ts,base+suffix,fixture.tokens[user]);const b=await call(s,base+suffix,fixture.tokens[user]);compare(a.json,b.json)}
   output.equivalence[label]=checks.length;
  }
  go1=await start(goBinary,['--db',path.join(server,'database.sqlite'),'--connections','1'],{ASUOPT_BENCH_SECRET:secret});
  output.goSqlite=go1.sqliteVersion;await parity(go1,'go1');await run(ts,'typescript');await run(go1,'go1');await stop(go1);go1=null;
  go4=await start(goBinary,['--db',path.join(server,'database.sqlite'),'--connections','4'],{ASUOPT_BENCH_SECRET:secret});
  await parity(go4,'go4');await run(go4,'go4');
  console.log('GO_BOARD_BENCH_JSON='+JSON.stringify(output));
 }finally{await stop(go4);await stop(go1);await stop(ts);fs.rmSync(tmp,{recursive:true,force:true})}
}
if(require.main===module)(tsMode?serveTS(process.argv[3]):main()).catch(e=>{console.error(e);process.exitCode=1});
module.exports={seed,modules,start,stop,compare,secret};

