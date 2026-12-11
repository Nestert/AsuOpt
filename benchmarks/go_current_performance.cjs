/** Synthetic localhost benchmark of current migration backend. No working database. */
const fs=require('fs'),path=require('path'),os=require('os'),assert=require('assert/strict');
const {performance}=require('perf_hooks'),{execFileSync}=require('child_process');
const {seed,modules,start,stop,compare,secret}=require('./go_board_compare.cjs');
const root=path.resolve(__dirname,'..');
const stats=x=>{const y=x.slice().sort((a,b)=>a-b);return Object.fromEntries([.5,.95,.99].map(p=>['p'+p*100,+y[Math.ceil(p*y.length)-1].toFixed(3)]))};
function proc(pid){const t=fs.readFileSync('/proc/'+pid+'/stat','utf8'),f=t.slice(t.lastIndexOf(')')+2).split(' '),s=fs.readFileSync('/proc/'+pid+'/status','utf8');return {ticks:Number(f[11])+Number(f[12]),peakMiB:Number(s.match(/VmHWM:\s+(\d+)/)?.[1]||0)/1024}}
async function main(){
 const n=Number(process.argv[2]||1000),binaryArg=process.argv[3]||'--ts-only';assert([100,1000,10000].includes(n));
 const tsOnly=binaryArg==='--ts-only',binary=tsOnly?null:path.resolve(binaryArg);
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'asuopt-current-perf-')),source=path.join(tmp,'server');
 fs.mkdirSync(source);fs.cpSync(path.join(root,'server/dist'),path.join(source,'dist'),{recursive:true});fs.symlinkSync(path.join(root,'server/node_modules'),path.join(source,'node_modules'),'dir');
 let svc;
 try{
  const fixture=await seed(source,n,{projectsFixture:true}),tick=Number(execFileSync('getconf',['CLK_TCK'],{encoding:'utf8'}));
  fixture.tokens=Array.from({length:20},(_,i)=>modules(source).req('jsonwebtoken').sign({id:i+1},secret,{expiresIn:'24h'}));
  const base='/api/documents/control-board-page?projectId='+fixture.projectId+'&date=2026-12-05&pageSize=50';
  const doc='/api/documents/page?projectId='+fixture.projectId+'&pageSize=50&page=1';
  const proj='/api/projects/'+fixture.projectId;
  const configs=[['ts',true,0],...tsOnly?[]:[['go_ro1',false,1],['go_ro4',false,4],['go_write1',true,1]]];
  const output={n,fixture:{...fixture,tokens:undefined},node:process.version,cpu:os.cpus()[0].model,cpus:os.availableParallelism(),metrics:{},comparisons:0};let baselines;
  const req=async(method,url,token,body)=>{const t=performance.now();const r=await fetch(svc.url+url,{method,headers:{Authorization:'Bearer '+token,...body?{'Content-Type':'application/json'}:{}},body:body?JSON.stringify(body):undefined});const j=await r.json();assert.equal(r.status,200,method+' '+url+': '+JSON.stringify(j));return {ms:performance.now()-t,j}};
  for(const [name,writable,connections] of configs){
   const copy=path.join(tmp,name,'server');fs.mkdirSync(path.dirname(copy));fs.cpSync(source,copy,{recursive:true,dereference:false});
   const args=name==='ts'?[path.join(__dirname,'go_board_compare.cjs'),'--serve-ts',copy]:['--db',path.join(copy,'database.sqlite'),'--connections',String(connections),...writable?['--write-fixture']:[]];
   svc=await start(name==='ts'?process.execPath:binary,args,{ASUOPT_GO_JWT_SECRET:secret});
   const get=(route,i)=>req('GET',route,fixture.tokens[i%20]);
   const cold=await get(base,0),parity=[cold.j,(await get(base+'&page=2',2)).j,(await get(doc,0)).j];
   if(!baselines)baselines=parity;else{compare(baselines[0],parity[0]);compare(baselines[1],parity[1]);assert.deepEqual(parity[2],baselines[2]);output.comparisons+=3}
   const before=proc(svc.child.pid),seq=[],batch=[],mixedReads=[],mixedWrites=[];let t=performance.now();
   for(let i=0;i<20;i++)seq.push((await get(i%2?doc:base,i)).ms);
   const seqWall=performance.now()-t;t=performance.now();
   for(let round=0;round<5;round++){const a=await Promise.all(Array.from({length:20},(_,i)=>get(i%2?doc:base,i)));batch.push(...a.map(x=>x.ms))}
   const batchWall=performance.now()-t;let mixedWall=null;
   if(writable){
    t=performance.now();
    for(let round=0;round<5;round++){
     const comment='Synthetic benchmark description '+round;
     const results=await Promise.all([req('PUT',proj,fixture.tokens[0],{description:comment}),...Array.from({length:19},(_,i)=>get(i%2?doc:base,i))]);
     mixedWrites.push(results[0].ms);mixedReads.push(...results.slice(1).map(x=>x.ms));
     assert.equal((await get(proj,0)).j.description,comment);
    }
    mixedWall=performance.now()-t;
   }
   const after=proc(svc.child.pid);
   output.metrics[name]={coldMs:+cold.ms.toFixed(3),seq:stats(seq),seqWall,concurrent20:stats(batch),batchWall,throughput:100000/batchWall,mixedReads:mixedReads.length?stats(mixedReads):null,mixedWrites:mixedWrites.length?stats(mixedWrites):null,mixedWall,cpuMs:(after.ticks-before.ticks)*1000/tick,peakMiB:after.peakMiB};
   await stop(svc);assert(svc.child.exitCode!==null||svc.child.signalCode!==null);svc=null;
  }
  console.log('GO_CURRENT_PERFORMANCE_JSON='+JSON.stringify(output));
 }finally{if(svc)await stop(svc);fs.rmSync(tmp,{recursive:true,force:true})}
}
main().catch(e=>{console.error(e);process.exitCode=1});
