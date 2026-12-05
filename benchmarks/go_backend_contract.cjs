/** Phase 1 migration contract tests, only fresh synthetic DB. */
const fs=require('fs'),os=require('os'),path=require('path'),assert=require('assert/strict');
const {seed,modules,start,stop,compare,secret}=require('./go_board_compare.cjs');
const root=path.resolve(__dirname,'..');
async function request(s,method,route,token){
 const r=await fetch(s.url+route,{method,headers:token?{Authorization:'Bearer '+token}:{}});
 const json=await r.json();return {status:r.status,json};
}
async function main(){
 const binary=path.resolve(process.argv[2]||'backend-go/asuopt-go');
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'asuopt-go-contract-')),server=path.join(tmp,'server');fs.mkdirSync(server);
 fs.cpSync(path.join(root,'server/dist'),path.join(server,'dist'),{recursive:true});fs.symlinkSync(path.join(root,'server/node_modules'),path.join(server,'node_modules'),'dir');
 let ts,go;
 try{
  const fixture=await seed(server,100),jwt=modules(server).req('jsonwebtoken');
  const token=jwt.sign({id:1},secret,{expiresIn:'24h'}),reviewer=jwt.sign({id:3},secret,{expiresIn:'24h'});
  ts=await start(process.execPath,[path.join(__dirname,'go_board_compare.cjs'),'--serve-ts',server],{});
  go=await start(binary,['--db',path.join(server,'database.sqlite'),'--connections','4'],{ASUOPT_GO_JWT_SECRET:secret});
  let count=0;
  async function same(method,route,tok=token){
   const a=await request(ts,method,route,tok),b=await request(go,method,route,tok);
   assert.equal(b.status,a.status,route);
   if(a.status>=400){assert.equal(b.json.error.code,a.json.error.code,route)}
   else if(route.includes('/control-board-page'))compare(a.json,b.json);
   else assert.deepEqual(b.json,a.json,route);
   count++;
  }
  await same('GET','/api/auth/me');await same('GET','/api/auth/me',reviewer);await same('POST','/api/auth/logout');
  const p=fixture.projectId;
  for(const page of [1,2,3])await same('GET','/api/documents/page?projectId='+p+'&pageSize=50&page='+page);
  await same('GET','/api/documents/review-users');
  for(const doc of [1,41,53,100]){
   await same('GET','/api/documents/'+doc);
   await same('GET','/api/documents/'+doc+'/versions');
  }
  for(const [doc,version] of [[1,1],[1,3],[41,123],[53,159],[1,99999]])await same('GET','/api/documents/'+doc+'/versions/'+version+'/review');
  for(const filter of ['', '&mine=1','&overdue=1','&status=draft','&status=in_review','&status=returned','&status=approved','&page=2','&page=999999'])
   await same('GET','/api/documents/control-board-page?projectId='+p+'&date=2026-12-05&pageSize=50'+filter,reviewer);
  await same('GET','/api/documents/999999');
  await same('GET','/api/documents/page?projectId=1&pageSize=101');
  await same('GET','/api/documents/control-board-page?projectId=99999');
  await same('GET','/api/auth/me',null);
  const expired=jwt.sign({id:1},secret,{expiresIn:-1});await same('GET','/api/auth/me',expired);
  const missing=jwt.sign({id:99999},secret,{expiresIn:'24h'});await same('GET','/api/auth/me',missing);
  // New foundation deliberately requires exp, as all real TS login tokens have 24h expiry.
  const noExpiry=await request(go,'GET','/api/auth/me',jwt.sign({id:1},secret));assert.equal(noExpiry.status,401);
  console.log('GO_BACKEND_CONTRACT_PASS='+count+' equivalent cases; explicit expiry requirement verified');
 }finally{await stop(go);await stop(ts);fs.rmSync(tmp,{recursive:true,force:true})}
}
main().catch(e=>{console.error(e);process.exitCode=1});
