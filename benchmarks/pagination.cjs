/** Synthetic disk-backed benchmark of actual compiled AsuOpt HTTP routes.
 * Run: cd server && npm run build; cd ..; node benchmarks/pagination.cjs 100 --runtime-indexes
 * Creates its own temporary DB; never opens the project's existing database.
 */
const fs = require('fs'), os = require('os'), path = require('path');
const {performance} = require('perf_hooks');
const {createRequire}=require('module');
const root=path.resolve(__dirname,'..');
const n=Number(process.argv[2]||100);
const runtimeIndexes=process.argv.includes('--runtime-indexes');
const pagesOnly=process.argv.includes('--pages-only');
if(![100,1000,10000].includes(n))throw Error('Choose 100, 1000 or 10000');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'asuopt-bench-'));
const server=path.join(tmp,'server');
fs.mkdirSync(server);fs.cpSync(path.join(root,'server/dist'),path.join(server,'dist'),{recursive:true});
fs.symlinkSync(path.join(root,'server/node_modules'),path.join(server,'node_modules'),'dir');
process.env.NODE_ENV='production'; process.env.JWT_SECRET='isolated-synthetic-benchmark-only-not-a-production-secret';
const requireLocal=createRequire(path.join(server,'dist/server.js'));
const express=requireLocal('express'), request=requireLocal('supertest'), jwt=requireLocal('jsonwebtoken');
const {sequelize}=requireLocal('./config/database');
const {initializeModels}=requireLocal('./config/initializeModels');
const {Project}=requireLocal('./models/Project');
const {User}=requireLocal('./models/User');
const {Document,DocumentVersion}=requireLocal('./models/Document');
const {DocumentReview}=requireLocal('./models/DocumentReview');
const {DocumentReviewTiming}=requireLocal('./models/DocumentReviewTiming');
const {DocumentAnnotation}=requireLocal('./models/DocumentAnnotation');
const {DocumentRemark}=requireLocal('./models/DocumentRemark');
const routes=requireLocal('./routes/documentRoutes').default;
const {errorHandler,notFoundHandler}=requireLocal('./middleware/errorHandler');
function stats(samples){const s=[...samples].sort((a,b)=>a-b);return {n:s.length,p50:+s[Math.ceil(s.length*.50)-1].toFixed(2),p95:+s[Math.ceil(s.length*.95)-1].toFixed(2),min:+s[0].toFixed(2),max:+s[s.length-1].toFixed(2)}}
async function bulk(Model,rows){for(let i=0;i<rows.length;i+=500)await Model.bulkCreate(rows.slice(i,i+500));}
async function main(){
  const db=path.join(server,'database.sqlite');
  if(path.resolve(sequelize.options.storage||'')!==db||fs.existsSync(db))throw Error('Refusing to initialize anything except a fresh isolated benchmark DB');
  await initializeModels();await sequelize.sync({force:true});
  if(!fs.existsSync(db))throw Error('Not disk-backed isolated DB');
  const project=await Project.create({name:'Synthetic benchmark',code:'BENCH',status:'active'});
  await bulk(User,Array.from({length:20},(_,i)=>({id:i+1,username:'bench-user-'+(i+1),email:'bench-'+(i+1)+'@example.test',password:'synthetic-only',role:'user',isActive:true})));
  const seedStart=performance.now();
  const docs=[],versions=[],reviews=[],timings=[],marks=[],remarks=[];
  const stamp=new Date(Date.now()-3600000).toISOString();
  for(let i=1;i<=n;i++){
    docs.push({id:i,projectId:project.id,name:'Synthetic drawing '+String(i).padStart(6,'0'),createdBy:1});
    for(let v=1;v<=3;v++){
      const id=(i-1)*3+v;
      versions.push({id,documentId:i,versionNumber:v,filename:'synthetic-'+i+'.pdf',storagePath:'unused-in-registry',uploadedBy:1,fileSize:12345});
      const status=v<3?'returned':i%5===0?'approved':i%5===1?'draft':i%5===2?'returned':'in_review';
      const decisions=status==='draft'?[]:status==='returned'?[{reviewerId:3,decision:'returned',comment:'Fixture',decidedAt:stamp}]:status==='approved'?[3,4,5].map(reviewerId=>({reviewerId,decision:'approved',comment:'Fixture',decidedAt:stamp})):[{reviewerId:3,decision:'approved',comment:'Fixture',decidedAt:stamp}];
      reviews.push({versionId:id,revisionLabel:String(v),dueDate:i%2?'2000-01-01':'2099-01-01',executorIds:[1,2],reviewerIds:[3,4,5],status,decisions});
      if(status!=='draft')timings.push({versionId:id,startedAt:new Date(Date.now()-7200000)});
      for(let a=1;a<=2;a++){
        const aid=(id-1)*2+a;
        marks.push({id:aid,versionId:id,page:1,shape:'rectangle',points:[{x:.1,y:.2},{x:.3,y:.4}],comment:'Synthetic remark',authorId:3});
        if(aid%3!==0)remarks.push({annotationId:aid,assigneeId:1,status:aid%2?'open':'closed',history:[{action:'assigned',actorId:3,assigneeId:1,at:stamp}]});
      }
    }
  }
  await bulk(Document,docs);await bulk(DocumentVersion,versions);await bulk(DocumentReview,reviews);await bulk(DocumentReviewTiming,timings);await bulk(DocumentAnnotation,marks);await bulk(DocumentRemark,remarks);
  if(runtimeIndexes){
    // Exact index names from ensureProjectMigration, which sync() alone does not create.
    await sequelize.query('CREATE INDEX IF NOT EXISTS idx_documents_project_id ON documents(project_id)');
    await sequelize.query('CREATE INDEX IF NOT EXISTS idx_document_versions_document_id ON document_versions(document_id)');
  }
  const seedMs=performance.now()-seedStart;
  const app=express();app.use(express.json());app.use('/api/documents',routes);app.use(notFoundHandler);app.use(errorHandler);
  const token=jwt.sign({id:1},process.env.JWT_SECRET);
  const agent=request(app);
  const endpoints={registry:'/api/documents?projectId='+project.id,board:'/api/documents/control-board?projectId='+project.id+'&date=2026-12-05',
    registryPage:'/api/documents/page?projectId='+project.id+'&page=1&pageSize=50',
    boardPage:'/api/documents/control-board-page?projectId='+project.id+'&date=2026-12-05&page=1&pageSize=50',
    boardMine:'/api/documents/control-board-page?projectId='+project.id+'&date=2026-12-05&page=1&pageSize=50&mine=1',
    boardOverdue:'/api/documents/control-board-page?projectId='+project.id+'&date=2026-12-05&page=1&pageSize=50&overdue=1'};
  if(pagesOnly){delete endpoints.registry;delete endpoints.board;}
  let queryMs=0,queryCount=0;
  sequelize.options.benchmark=true;sequelize.options.logging=(_,ms)=>{queryCount++;queryMs+=typeof ms==='number'?ms:0};
  const output={docs:n,runtimeIndexes,pagesOnly,versions:versions.length,annotations:marks.length,remarks:remarks.length,seedMs:Math.round(seedMs),dbBytes:fs.statSync(db).size,node:process.version,cpu:os.cpus()[0]?.model,cpus:os.availableParallelism?.()??os.cpus().length,memBytes:os.totalmem(),endpoints:{}};
  async function one(url){const start=performance.now();const res=await agent.get(url).set('Authorization','Bearer '+token);if(res.status!==200)throw Error(res.status+' '+res.text.slice(0,500));return {ms:performance.now()-start,bytes:Buffer.byteLength(res.text)}}
  for(const [key,url] of Object.entries(endpoints)){
    await one(url); // explicit warm-up; no cache eviction or true cold disk claim
    const samples=[],dbTimes=[],counts=[];let bytes=0;
    const cpu=process.cpuUsage(); const t=performance.now();const initialRss=process.memoryUsage.rss();let peakRss=initialRss;
    const reps=n===10000?5:10;
    for(let i=0;i<reps;i++){queryCount=0;queryMs=0;let r=await one(url);samples.push(r.ms);bytes=r.bytes;dbTimes.push(queryMs);counts.push(queryCount);peakRss=Math.max(peakRss,process.memoryUsage.rss());}
    const usage=process.cpuUsage(cpu);
    output.endpoints[key]={latencyMs:stats(samples),dbDriverSumMs:stats(dbTimes),queryCount:counts,bytes,wallMs:Math.round(performance.now()-t),cpuMs:Math.round((usage.user+usage.system)/1000),rssStartMiB:Math.round(initialRss/1048576),rssSamplePeakMiB:Math.round(peakRss/1048576)};
    if(['registry','board','registryPage','boardPage'].includes(key)){
      const concurrent=pagesOnly?20:n===100?20:n===1000?5:1;
      const started=performance.now();const results=await Promise.all(Array.from({length:concurrent},()=>one(url)));
      output.endpoints[key].concurrent={users:concurrent,latencyMs:stats(results.map(r=>r.ms)),batchMs:Math.round(performance.now()-started)};
    }
  }
  const [sql]=await sequelize.query('EXPLAIN QUERY PLAN SELECT d.id, v.id FROM documents d JOIN document_versions v ON v.document_id=d.id WHERE d.project_id='+project.id+' ORDER BY v.version_number DESC');
  output.queryPlan=sql;
  if(runtimeIndexes){
    const paged='SELECT d.id,d.name,v.id AS version_id,v.version_number FROM documents d LEFT JOIN document_versions v ON v.id=(SELECT x.id FROM document_versions x WHERE x.document_id=d.id ORDER BY x.version_number DESC,x.id DESC LIMIT 1) WHERE d.project_id='+project.id+' ORDER BY d.name,d.id LIMIT 50';
    const samples=[];let count=0;
    for(let i=0;i<10;i++){const t=performance.now();const [rows]=await sequelize.query(paged);samples.push(performance.now()-t);count=rows.length;}
    output.prototypePagedSql={rows:count,latencyMs:stats(samples),note:'Different output: 50-row latest-version projection only, not equivalent to full registry API'};
  }
  output.processMaxRssMiB=Math.round(process.resourceUsage().maxRSS/1024);
  console.log('BENCHMARK_JSON='+JSON.stringify(output));
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{await sequelize.close();fs.rmSync(tmp,{recursive:true,force:true});});
