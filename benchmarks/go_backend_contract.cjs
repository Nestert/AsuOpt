/** Phase 1 migration contract tests, only fresh synthetic DB. */
const fs=require('fs'),os=require('os'),path=require('path'),assert=require('assert/strict'),crypto=require('crypto');
const {seed,modules,start,stop,compare,secret}=require('./go_board_compare.cjs');
const root=path.resolve(__dirname,'..');
async function request(s,method,route,token,body){
 const r=await fetch(s.url+route,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
 const json=await r.json();return {status:r.status,json,disposition:r.headers.get('content-disposition')};
}
function normalizeReview(v){
 if(v===null||typeof v!=='object')return v;
 if(Array.isArray(v))return v.map(normalizeReview);
 const out={};for(const [k,x] of Object.entries(v)){
  if(['createdAt','updatedAt','decidedAt','created_at','updated_at','started_at','startedAt','finishedAt','requestId','at'].includes(k)){if(k!=='requestId'){assert(Number.isFinite(Date.parse(x)),k+' timestamp');out[k]='valid-time'}continue;}
  out[k]=normalizeReview(x);
 }return out;
}
// The old Go API exposes a global catalog; Node now requires a project.
// Compare shared fields only after checking the new ownership explicitly.
function scoped(route,project=1){
 return route+(route.includes('?')?'&':'?')+'projectId='+project;
}
function sharedFields(value){
 if(!value||typeof value!=='object')return value;
 if(Array.isArray(value))return value.map(sharedFields);
 const out={};
 for(const [k,v] of Object.entries(value))out[k]=sharedFields(v);
 if('deviceReferenceId' in out||'signalId' in out||('totalCount' in out&&'id' in out)){
  assert.equal(out.projectId,out.deviceReferenceId===1?2:1,'unexpected project for '+JSON.stringify(out));
  delete out.projectId;
 }
 return out;
}
const totals=(ai,ao,di,dout)=>Object.entries({AI:ai,AO:ao,DI:di,DO:dout})
 .filter(([,n])=>n!==null).map(([type,totalCount])=>({type,totalCount}));

async function reviewParity(binary,tmp,source,jwt){
 const dirs=['review-ts','review-go'].map(name=>path.join(tmp,name));
 for(const dir of dirs){
  fs.mkdirSync(dir);fs.cpSync(path.join(source,'dist'),path.join(dir,'dist'),{recursive:true});
  fs.symlinkSync(path.join(root,'server/node_modules'),path.join(dir,'node_modules'),'dir');
  for(const f of ['database.sqlite','.asuopt-synthetic-fixture'])fs.copyFileSync(path.join(source,f),path.join(dir,f));
  fs.cpSync(path.join(source,'uploads'),path.join(dir,'uploads'),{recursive:true});
  fs.mkdirSync(path.join(dir,'src/workers'),{recursive:true});fs.copyFileSync(path.join(root,'server/src/workers/render_pdf_page.py'),path.join(dir,'src/workers/render_pdf_page.py'));
 }
 let a,b,count=0;
 const token=id=>jwt.sign({id},secret,{expiresIn:'24h'});
 const draft={revisionLabel:' A ',dueDate:'2026-12-31',executorIds:[1,2],reviewerIds:[3,4],status:'draft'};
 const route=(doc,version)=>'/api/documents/'+doc+'/versions/'+version+'/review';
 const check=async(method,url,id,data,status,project=1)=>{
  const needsProject=url==='/api/device-references/batch'||url.startsWith('/api/signals')||['/api/import/signal-categories','/api/import/kip','/api/import/zra','/api/import/temp'].includes(url)||
    (method==='DELETE'&&!url.includes('?')&&/^\/api\/(devices|device-references|database\/tables)\//.test(url));
  const nodeURL=needsProject?scoped(url,project):url;
  const left=await request(a,method,nodeURL,token(id),data),right=await request(b,method,url,token(id),data);
  assert.equal(left.status,status,url);assert.equal(right.status,status,url);
  if(url==='/api/signals/clear'&&status===200){
   assert.equal(left.json.message,'Все сигналы проекта успешно удалены');
   assert.equal(right.json.message,'Все сигналы успешно удалены');
   assert.equal(left.json.success,true);assert.equal(right.json.success,true);
   assert.equal(left.json.deletedCount,right.json.deletedCount);
  }else assert.deepEqual(normalizeReview(right.json),normalizeReview(sharedFields(left.json)),url);
  count++;return right.json;
 };
 try{
  a=await start(process.execPath,[path.join(__dirname,'go_board_compare.cjs'),'--serve-ts',dirs[0]],{});
  b=await start(binary,['--db',path.join(dirs[1],'database.sqlite'),'--write-fixture','--pdf-worker',path.join(root,'server/src/workers/render_pdf_page.py')],{ASUOPT_GO_JWT_SECRET:secret});
  const form=(fields,withFile)=>{const f=new FormData();for(const [k,v] of Object.entries(fields))f.append(k,v);if(withFile)f.append('file',new Blob([Buffer.from('Synthetic document content')],{type:'text/plain'}),'Test sheet.txt');return f};
  const create=async(fields,withFile,status)=>{
   const results=await Promise.all([a,b].map(async backend=>{const r=await fetch(backend.url+'/api/documents',{method:'POST',headers:{Authorization:'Bearer '+token(1)},body:form(fields,withFile)});assert.equal(r.status,status,await r.clone().text());return r.json()}));
   assert.deepEqual(normalizeReview(results[1]),normalizeReview(results[0]));count++;return results[0];
  };
  await create({projectId:1},true,400);
  await create({projectId:1,name:'Synthetic new doc'},false,400);
  await create({projectId:'invalid',name:'Synthetic new doc'},true,400);
  const created=await create({projectId:1,name:'Synthetic new doc',description:'Synthetic description',changeComment:'First issue'},true,201);
  for(const backend of [a,b]){const r=await fetch(backend.url+'/api/documents/'+created.id+'/versions/'+created.latestVersion.id+'/download',{headers:{Authorization:'Bearer '+token(1)}});assert.equal(r.status,200);assert.equal(await r.text(),'Synthetic document content');}
  const upload=async(doc,bytes,filename,type)=>{
   const results=await Promise.all([a,b].map(async backend=>{const f=new FormData();f.append('changeComment','Second issue');f.append('file',new Blob([bytes],{type}),filename);const r=await fetch(backend.url+'/api/documents/'+doc+'/versions',{method:'POST',headers:{Authorization:'Bearer '+token(1)},body:f});assert.equal(r.status,201,await r.clone().text());return r.json()}));
   assert.deepEqual(normalizeReview(results[1]),normalizeReview(results[0]));count++;return results[0];
  };
  const waitReport=async(backend,doc,id)=>{for(let i=0;i<100;i++){const r=await request(backend,'GET','/api/documents/'+doc+'/comparisons/'+id,token(1));assert.equal(r.status,200);if(r.json.status==='DONE'||r.json.status==='FAILED')return r.json;await new Promise(resolve=>setTimeout(resolve,100))}throw Error('comparison timed out')};
  const next=await upload(created.id,Buffer.from('Second version'),'Test sheet.txt','text/plain');assert.equal(next.versionNumber,2);
  const reports=await Promise.all([a,b].map(backend=>waitReport(backend,created.id,next.comparisonId)));
  assert.deepEqual(normalizeReview(reports[1]),normalizeReview(reports[0]));count++;
  const pdf=fs.readFileSync(path.join(source,'uploads/documents/synthetic-1.pdf'));
  const pdfVersion=await upload(1,pdf,'Revised sheet.pdf','application/pdf');
  const readPair=async(doc,revision)=>Promise.all([a,b].map(backend=>waitReport(backend,doc,revision.comparisonId)));
  for(const report of await readPair(1,pdfVersion)){
   assert.equal(report.status,'DONE');assert.equal(report.reportJson.pageCount,2);assert.equal(report.reportJson.changedPages,1);
   assert.deepEqual(report.reportJson.diffs[0].added,['Synthetic revision 1']);assert.deepEqual(report.reportJson.diffs[0].removed,['Synthetic revision 3']);
  }
  count++;
  // Upload the same PDF bytes to both servers. A drawn line represents a sheet with no text layer.
  const PDFDocument=modules(source).req('pdfkit');
  const makePDF=pages=>new Promise((resolve,reject)=>{
   const pdf=new PDFDocument({autoFirstPage:false}),chunks=[];
   pdf.on('data',chunk=>chunks.push(chunk)).on('end',()=>resolve(Buffer.concat(chunks))).on('error',reject);
   for(const text of pages){pdf.addPage();if(text)pdf.text(text);else pdf.moveTo(20,20).lineTo(80,80).stroke();}
   pdf.end();
  });
  const revision=async pages=>readPair(created.id,await upload(created.id,await makePDF(pages),'Parameters.pdf','application/pdf'));
  await revision(['100\n150\n100','Valve']); // previous version was not a PDF
  for(const report of await revision(['100\n150\n150','Valve'])){
   assert.equal(report.status,'DONE');assert.deepEqual(report.reportJson.diffs[0],{page:1,changed:true,added:['150'],removed:['100']});
   assert.match(report.reportText,/− 100/);assert.match(report.reportText,/\+ 150/);
  }
  for(const report of await revision(['100\n150','Valve'])){
   assert.match(report.reportText,/− 150/);assert.doesNotMatch(report.reportText,/Страница удалена/);
  }
  for(const report of await revision(['100\n150']))assert.match(report.reportText,/Страница удалена/);
  for(const report of await revision(['100\n150','Valve']))assert.match(report.reportText,/Новая страница/);
  for(const report of await revision(['100\n150','Valve'])){
   assert.equal(report.reportJson.changedPages,0);assert.match(report.reportText,/Текст не изменился/);
  }
  for(const report of await revision(['150\n100','Valve'])){
   assert.match(report.reportText,/Изменился порядок строк/);
  }
  for(const report of await revision(['150\n100',''])){
   assert.equal(report.status,'FAILED');assert.match(report.warnings.join(' '),/2/);assert.doesNotMatch(report.reportText||'',/не изменился/);
  }
  const disposable=await create({projectId:1,name:'Synthetic disposable doc'},true,201);
  await check('DELETE','/api/documents/'+disposable.id,1,undefined,200);
  await check('GET','/api/documents/'+disposable.id,1,undefined,404);
  await check('DELETE','/api/documents/'+disposable.id,1,undefined,404);
  for(const dir of dirs)assert(!fs.existsSync(path.join(dir,'uploads/documents',String(disposable.id))));
  await check('DELETE','/api/documents/1',1,undefined,409);
  const v=route(1,3),missing=route(41,123);
  await check('PUT',v,1,{...draft,reviewerIds:[1,3]},400);
  await check('PUT',v,1,{...draft,reviewerIds:[3,20]},400);
  await check('PUT',v,3,draft,403);
  await check('PUT',v,1,draft,200);
  await check('PUT',v,1,{...draft,status:'in_review',reviewerIds:[]},400);
  await check('PUT',v,1,{...draft,status:'in_review'},200);
  for(const [url,range] of [
   ['/api/documents/1/versions/3/download',null],
   ['/api/documents/1/versions/3/download','bytes=0-31'],
   ['/api/documents/1/comparisons/1/download?format=txt',null]
  ]){
   const headers={Authorization:'Bearer '+token(3),...(range?{Range:range}:{})};
   const left=await fetch(a.url+url,{headers}),right=await fetch(b.url+url,{headers});
   assert.equal(left.status,range?206:200);assert.equal(right.status,left.status);
   for(const header of ['content-type','content-disposition','content-range'])assert.equal(right.headers.get(header),left.headers.get(header),header);
   assert.deepEqual(Buffer.from(await right.arrayBuffer()),Buffer.from(await left.arrayBuffer()));count++;
  }
  await check('GET','/api/documents/2/versions/3/download',3,undefined,404);
  await check('GET','/api/documents/2/versions/4/download',3,undefined,404);
  await check('GET','/api/documents/2/comparisons/1/download',3,undefined,404);
  await check('GET','/api/documents/1/comparisons/2/download',3,undefined,409);
  await check('GET','/api/documents/1/comparisons/3/download',3,undefined,409);
  const preview='/api/documents/1/versions/3/pages/';
  for(const [page,zoom] of [[1,100],[1,300],[2,150]]){
   const url=preview+page+'?zoom='+zoom;
   const left=await fetch(a.url+url,{headers:{Authorization:'Bearer '+token(3)}}),right=await fetch(b.url+url,{headers:{Authorization:'Bearer '+token(3)}});
   assert.equal(left.status,200);assert.equal(right.status,200);assert.equal(left.headers.get('x-pdf-pages'),'2');assert.equal(right.headers.get('x-pdf-pages'),'2');
   assert.deepEqual(Buffer.from(await right.arrayBuffer()),Buffer.from(await left.arrayBuffer()));count++;
  }
  await check('GET',preview+'3',3,undefined,422);
  await check('GET',preview+'1?zoom=400',3,undefined,400);
  const annotation=preview+'2/annotations',mark={shape:'rectangle',points:[{x:.1,y:.2},{x:.3,y:.4}],comment:' Synthetic annotation '};
  await check('POST',annotation,3,{...mark,points:[{x:-.1,y:.2},{x:.3,y:.4}]},400);
  await check('POST',annotation,1,mark,403);
  await check('POST',annotation,3,mark,201);
  await check('GET',annotation,3,undefined,200);

  await check('PUT',v,1,draft,409);
  await check('POST',v+'/decision',3,{decision:'returned',comment:''},400);
  await check('POST',v+'/decision',1,{decision:'approved',comment:''},403);
  let result=await check('POST',v+'/decision',3,{decision:'approved',comment:' OK '},200);assert.equal(result.status,'in_review');
  await check('POST',v+'/decision',3,{decision:'approved',comment:''},409);
  result=await check('POST',v+'/decision',4,{decision:'approved',comment:''},200);assert.equal(result.status,'approved');
  await check('GET',v,1,undefined,200);
  await check('PUT',missing,1,{...draft,dueDate:null,status:'in_review'},200);
  result=await check('POST',missing+'/decision',3,{decision:'returned',comment:' revise '},200);assert.equal(result.status,'returned');
  await check('POST',missing+'/decision',4,{decision:'approved',comment:''},409);
  await check('GET',missing,1,undefined,200);
  const concurrent=route(6,18);
  await check('PUT',concurrent,1,{...draft,status:'in_review'},200);
  for(const backend of [a,b]){
   const result=await Promise.all([3,4].map(id=>request(backend,'POST',concurrent+'/decision',token(id),{decision:'approved',comment:'parallel'})));
   assert(result.every(r=>r.status===200));const final=await request(backend,'GET',concurrent,token(1));
   assert.equal(final.json.status,'approved');assert.deepEqual(final.json.decisions.map(d=>d.reviewerId).sort(),[3,4]);
  }
  const remark=(id,action)=>'/api/documents/1/remarks/'+id+'/'+action;
  await check('PUT',remark(1,'assignee'),4,{assigneeId:2},403);
  await check('PUT',remark(1,'assignee'),3,{assigneeId:20},400);
  await check('PUT',remark(1,'assignee'),3,{assigneeId:2},200);
  await check('PUT',remark(1,'assignee'),3,{assigneeId:2},200);
  await check('POST',remark(1,'correction'),2,{versionId:1,page:1,comment:'invalid target'},400);
  await check('POST',remark(1,'correction'),2,{versionId:2,page:3,comment:'invalid page'},422);
  await check('POST',remark(1,'correction'),1,{versionId:2,page:1,comment:'not assigned'},403);
  await check('POST',remark(1,'correction'),2,{versionId:2,page:1,comment:' corrected '},200);
  await check('POST',remark(1,'verify'),3,{decision:'reopened',comment:'not yet'},200);

  await check('PUT',remark(3,'assignee'),1,{assigneeId:2},200);
  await check('PUT',remark(2,'assignee'),3,{assigneeId:2},409);
  await check('POST',remark(5,'verify'),1,{decision:'closed',comment:'done'},403);
  await check('POST',remark(1,'verify'),3,{decision:'closed',comment:'done'},409);
  await check('POST',remark(5,'verify'),3,{decision:'closed',comment:'done'},200);
  await check('POST',remark(5,'verify'),3,{decision:'reopened',comment:'more work'},200);
  await check('POST',remark(5,'verify'),3,{decision:'reopened',comment:'more work'},409);
  await check('POST',remark(2,'verify'),3,{decision:'reopened',comment:'review again'},200);
  await check('GET','/api/documents/1/remarks',1,undefined,200);
  for(const [catalog,fields] of [['kip',{manufacturer:'Revised fixture',controlPoints:5,note:'Test'}],['zra',{valveType:'Revised fixture',fittingsCount:4,note:'Test'}]]){
   const url='/api/'+catalog+'/1';
   await check('PUT',url,1,fields,200);
   await check('PUT',url,1,{note:null},200);
   await check('PUT',url,1,{note:null},200);
   await check('GET',url,1,undefined,200);
   await check('PUT','/api/'+catalog+'/99999',1,fields,404);
  }
  const cRef=await check('POST','/api/device-references',1,{reference:{posDesignation:'NEW-KIP',deviceType:'Synthetic',projectId:1},dataType:'kip',kip:{manufacturer:'Fixture',controlPoints:4}},201);
  const rURL='/api/device-references/'+cRef.reference.id;
  await check('PUT',rURL,1,{description:'Changed',systemCode:'SYS'},200);
  await check('GET',rURL,1,undefined,200);
  const zRef=await check('POST','/api/device-references',1,{reference:{posDesignation:'NEW-ZRA',deviceType:'Other',projectId:1},dataType:'zra',zra:{valveType:'Fixture',fittingsCount:2}},201);
  const uRef=await check('POST','/api/device-references',1,{reference:{posDesignation:'NEW-UNKNOWN',deviceType:'Other',projectId:1},dataType:'unknown'},201);
  const batch={ids:[cRef.reference.id,zRef.reference.id,uRef.reference.id],updates:{description:'Batch fixture'},kipUpdates:{manufacturer:'Batch KIP',controlPoints:0},zraUpdates:{valveType:'Batch ZRA',fittingsCount:0}};
  await check('PUT','/api/device-references/batch',3,batch,403);
  for(const invalid of [
    {...batch,ids:[cRef.reference.id,cRef.reference.id]},
    {...batch,ids:[cRef.reference.id,999999]},
    {...batch,updates:{projectId:2}},
    {...batch,kipUpdates:{controlPoints:-1}}
  ])assert.equal((await request(b,'PUT','/api/device-references/batch',token(19),invalid)).status,400);
  for(const ref of [cRef,zRef,uRef])await check('GET','/api/device-references/'+ref.reference.id,1,undefined,200);
  await check('PUT','/api/device-references/batch',19,batch,200);
  for(const ref of [cRef,zRef,uRef])await check('GET','/api/device-references/'+ref.reference.id,1,undefined,200);
  for(const ref of [cRef,zRef,uRef]){
   const url='/api/device-references/'+ref.reference.id;
   await check('DELETE',url,1,undefined,200);
   await check('GET',url,1,undefined,404);
   await check('DELETE',url,1,undefined,404);
  }
  // Case/space variants only: keep populated record, never cross project.
  const makeDup=(pos,projectId,linked)=>check('POST','/api/device-references',1,{reference:{posDesignation:pos,deviceType:'Dedup fixture',projectId},dataType:linked?'kip':'unknown',...(linked?{kip:{manufacturer:'Fixture'}}:{})},201);
  const dupA=await makeDup('DEDUP-1',1,false),dupB=await makeDup(' dedup-1 ',1,true),dupOther=await makeDup('DEDUP-1',2,false);
  const dedup='/api/device-references/duplicates?projectId=1';
  await check('DELETE',dedup,3,undefined,403);
  const resultDedup=await check('DELETE',dedup,19,undefined,200);assert.equal(resultDedup.count,1);
  await check('GET','/api/device-references/'+dupA.reference.id,1,undefined,404);
  for(const ref of [dupB,dupOther])await check('GET','/api/device-references/'+ref.reference.id,1,undefined,200);
  await check('DELETE',dedup,19,undefined,200);
  const conflict=await makeDup('DEDUP-1',1,true);
  assert.equal((await request(b,'DELETE',dedup,token(19))).status,409);
  for(const ref of [dupB,dupOther,conflict]){
   await check('GET','/api/device-references/'+ref.reference.id,1,undefined,200);
   await check('DELETE','/api/device-references/'+ref.reference.id,1,undefined,200,ref.reference.projectId);
  }
  const signal={name:'Synthetic new signal',type:' analog input ',description:'Fixture',totalCount:2,category:'Test',connectionType:'2-wire',voltage:'24V'};
  const createdSignal=await check('POST','/api/signals',1,signal,201);
  await check('POST','/api/signals',1,signal,400);
  await check('PUT','/api/signals/'+createdSignal.id,1,{type:'bad'},400);
  await check('PUT','/api/signals/99999',1,{name:'Missing'},404);
  await check('PUT','/api/signals/'+createdSignal.id,1,{description:null,totalCount:5,category:'Revised'},200);
  await check('PUT','/api/signals/'+createdSignal.id,1,{type:'DO',name:'Synthetic renamed'},200);
  await check('GET','/api/signals?type=DO',1,undefined,200);
  // Device 1 belongs to reference 4 by tag. Reference 1 is in the archive.
  const assignURL='/api/signals/assign',assign={deviceId:1,signalId:1,count:4};
  assert.equal((await request(a,'POST',scoped(assignURL),token(1),assign)).status,404);
  const nodeLink=await request(a,'POST',scoped(assignURL),token(1),{...assign,deviceId:4});
  const goLink=await request(b,'POST',assignURL,token(1),assign);
  assert.equal(nodeLink.status,200);assert.equal(goLink.status,200);
  assert.equal(nodeLink.json.deviceId,4);assert.equal(goLink.json.deviceId,1);
  assert.deepEqual({...normalizeReview(sharedFields(nodeLink.json)),deviceId:1},normalizeReview(goLink.json));
  async function summaries(ai,legacyDO){
   const url='/api/signals/summary';
   const node=await request(a,'GET',scoped(url),token(1)),legacy=await request(b,'GET',url,token(1));
   assert.equal(node.status,200);assert.equal(legacy.status,200);
   assert.deepEqual(node.json,totals(ai,null,3,null));
   assert.deepEqual(legacy.json,totals(ai,1,2,legacyDO));
  }
  await check('POST','/api/signals/assign',1,{deviceId:3,signalId:1,count:2},200);
  await check('GET','/api/signals/device/3',1,undefined,200);
  await summaries(7,10);
  await check('DELETE','/api/signals/device/3/signal/1',1,undefined,200);
  await check('DELETE','/api/signals/device/3/signal/1',1,undefined,404);
  await check('POST','/api/signals/assign',1,{deviceId:99999,signalId:1,count:1},404);
  await check('POST','/api/signals/assign',1,{deviceId:1,signalId:99999,count:1},404);
  await check('POST','/api/signals/assign',1,{deviceId:2,signalId:createdSignal.id,count:1},200);
  await check('DELETE','/api/signals/device/2/signal/'+createdSignal.id,1,undefined,200);
  await summaries(5,5);
  const device={systemCode:' SYN ',equipmentCode:'EQ',lineNumber:' L1 ',cabinetName:' CAB ',deviceDesignation:'D-NEW',deviceType:'Motor',description:'Synthetic',parentId:1,projectId:1};
  const createdDevice=await check('POST','/api/devices',1,device,201);
  const deviceURL='/api/devices/'+createdDevice.id;
  await check('PUT',deviceURL,1,{description:null,deviceDesignation:' D-NEW2 ',parentId:null},200);
  await check('GET',deviceURL,1,undefined,200);
  await check('DELETE',deviceURL,1,undefined,200);
  await check('GET',deviceURL,1,undefined,404);
  await check('DELETE','/api/signals/clear',1,undefined,403);
  await check('DELETE','/api/signals/1',1,undefined,200);
  await check('DELETE','/api/signals/1',1,undefined,404);
  assert.deepEqual((await request(a,'GET',scoped('/api/signals/device/4'),token(1))).json,[]);
  assert.deepEqual((await request(b,'GET','/api/signals/device/1',token(1))).json,[]);
  const cleared=await check('DELETE','/api/signals/clear',19,undefined,200);
  assert(cleared.deletedCount>0);
  await check('GET','/api/signals',1,undefined,200);
  await check('GET','/api/signals/summary',1,undefined,200);
  const empty=await check('DELETE','/api/signals/clear',19,undefined,200);
  assert.equal(empty.deletedCount,0);
  const categoryCSV='Категория;Вид сигнала;Описание сигнала;Тип подключения;Напряжение\nТест;ai;Температура;2-провод;4-20mA\nТест;MODBUS;Состояние;;24V\nТест;ai;Температура;2-провод;4-20mA\nТест;;Пропуск;;\n';
  async function categoryUpload(backend,raw,map){
   const f=new FormData();f.append('file',new Blob([raw],{type:'text/csv'}),'categories.csv');if(map)f.append('columnMap',JSON.stringify(map));
   const r=await fetch(backend.url+(backend===a?scoped('/api/import/signal-categories'):'/api/import/signal-categories'),{method:'POST',headers:{Authorization:'Bearer '+token(19)},body:f});assert.equal(r.status,200,await r.clone().text());return r.json();
  }
  for(const [raw,map,expected] of [[categoryCSV,null,2],[categoryCSV,null,0],['group;kind;text\nТест 2;АНАЛОГ ВЫХОД;Задание\n',{category:'group',signalType:'kind',description:'text'},1]]){
   const left=await categoryUpload(a,raw,map),right=await categoryUpload(b,raw,map);assert.deepEqual(right,left);assert.equal(right.count,expected);count++;
  }
  await check('POST','/api/import/signal-categories',3,undefined,403);
  await check('POST','/api/import/signal-categories',19,{},400);
  async function deviceImport(backend,kind,raw,map,projectId=1){
   const f=new FormData();f.append('file',new Blob([raw],{type:'text/csv'}),'devices.csv');if(map)f.append('columnMap',JSON.stringify(map));
   const r=await fetch(backend.url+'/api/import/'+kind+'?projectId='+projectId,{method:'POST',headers:{Authorization:'Bearer '+token(19)},body:f});assert.equal(r.status,200,await r.clone().text());return r.json();
  }
  const kipCSV='Позиционное обозначение ОТХ,Тип прибора,Описание,Количество точек контроля,Производитель\nSYN-KIP-1,Датчик,"Тест  описание",2,Тест\nSYN-KIP-1,Датчик,Дубликат,1,Тест\n,Датчик,,0,\n';
  const zraCSV='Позиция запорной арматуры,Конструктивное исполнение,Кол-во ответных фитингов,Примечание\nSYN-ZRA-1,Клапан,2,"Тест  примечание"\nSYN-ZRA-2,,0,\n';
  for(const [kind,raw,map,pid,expected] of [['kip',kipCSV,null,1,1],['kip',kipCSV,null,1,0],['kip',kipCSV,null,2,1],['zra',zraCSV,null,1,2],['zra',zraCSV,null,1,0],['kip','tag,type,points\nSYN-KIP-2,Датчик,3\n',{posDesignation:'tag',deviceType:'type',controlPoints:'points'},1,1]]){
   const left=await deviceImport(a,kind,raw,map,pid),right=await deviceImport(b,kind,raw,map,pid);assert.deepEqual(right,left);assert.equal(right.count,expected);count++;
  }
  for(const kind of ['kip','zra']){
   await check('POST','/api/import/'+kind,3,undefined,403);
   await check('POST','/api/import/'+kind,19,{},400);
  }
  // Verify the Go transaction rolls back on an invalid count, including its reference.
  const invalidForm=new FormData();invalidForm.append('file',new Blob(['Позиционное обозначение ОТХ,Тип прибора,Количество точек контроля\nSYN-ROLLBACK-1,Датчик,1\nSYN-ROLLBACK-2,Датчик,bad\n']),'invalid.csv');
  const invalidResponse=await fetch(b.url+'/api/import/kip',{method:'POST',headers:{Authorization:'Bearer '+token(19)},body:invalidForm});assert.equal(invalidResponse.status,400);
  // Synthetic files provisioned by the fixture, independent of preview uploads.
  for(const dir of dirs){
   fs.mkdirSync(path.join(dir,'tmp'),{recursive:true});
   fs.writeFileSync(path.join(dir,'tmp','kip-fixture.csv'),'Позиционное обозначение ОТХ,Тип прибора\nSYN-TEMP-KIP,Датчик\n');
   fs.writeFileSync(path.join(dir,'tmp','zra-fixture.csv'),'Позиция запорной арматуры,Конструктивное исполнение\nSYN-TEMP-ZRA,Клапан\n');
  }
  for(const kind of ['kip','zra']){
   const body={fileName:kind+'-fixture.csv',type:kind};
   const first=await check('POST','/api/import/temp',19,body,200);assert.equal(first.count,1);
   const repeat=await check('POST','/api/import/temp',19,body,200);assert.equal(repeat.count,0);
   await check('POST','/api/import/temp',3,body,403);
  }
  // Preview -> import verifies the real two-step UI flow on each fixture.
  for(const backend of [a,b]){
   const f=new FormData();f.append('file',new Blob(['Категория;Вид сигнала;Описание сигнала\nТест 3;DO;Команда\n'],{type:'text/csv'}),'preview.csv');
   const preview=await fetch(backend.url+'/api/import/analyze',{method:'POST',headers:{Authorization:'Bearer '+token(19)},body:f});assert.equal(preview.status,200);const previewResult=await preview.json();
   const imported=await request(backend,'POST',backend===a?scoped('/api/import/signal-categories'):'/api/import/signal-categories',token(19),{tempFileName:previewResult.tempFileName});assert.equal(imported.status,200);assert.equal(imported.json.count,1);
  }count++;




 }finally{await stop(a);await stop(b)}
 const sqlite=modules(source).req('sqlite3');
 async function snapshot(dir){
  const db=new sqlite.Database(path.join(dir,'database.sqlite'),sqlite.OPEN_READONLY);
  const all=q=>new Promise((resolve,reject)=>db.all(q,(e,rows)=>e?reject(e):resolve(rows)));
  try{
   const reviews=await all('SELECT * FROM document_reviews ORDER BY version_id');
   for(const r of reviews){for(const k of ['executor_ids','reviewer_ids','decisions'])r[k]=JSON.parse(r[k]);}
   for(const r of reviews)if(r.version_id===18)r.decisions.sort((a,b)=>a.reviewerId-b.reviewerId);
   const remarks=await all('SELECT * FROM document_remarks ORDER BY annotation_id');for(const r of remarks)r.history=JSON.parse(r.history);
   const timings=await all('SELECT * FROM document_review_timings ORDER BY version_id');
   const versions=await all('SELECT * FROM document_versions ORDER BY id');
   const devices=await all('SELECT * FROM devices ORDER BY id');
   const annotations=await all('SELECT * FROM document_annotations ORDER BY id');for(const x of annotations)x.points=JSON.parse(x.points);
   const references=await all('SELECT * FROM device_references ORDER BY id');
   const kips=await all('SELECT * FROM kips ORDER BY id');
   const zras=await all('SELECT * FROM zras ORDER BY id');
   const signals=await all("SELECT * FROM signals ORDER BY id");
   const links=await all("SELECT * FROM device_signals ORDER BY id");
   return normalizeReview({reviews,timings,versions,remarks,annotations,devices,references,kips,zras,signals,links});
  }finally{await new Promise(resolve=>db.close(resolve))}
 }
 const nodeSnapshot=await snapshot(dirs[0]),goSnapshot=await snapshot(dirs[1]);
 // The legacy writer relies on SQLite DEFAULT 1 for imported detail rows.
 for(const key of ['kips','zras'])for(const row of nodeSnapshot[key]){
  const owner=nodeSnapshot.references.find(ref=>ref.id===row.deviceReferenceId).project_id;
  const legacy=goSnapshot[key].find(detail=>detail.id===row.id);
  assert.equal(row.project_id,owner);
  assert.equal(legacy.project_id,row.deviceReferenceId===1?2:1);
  legacy.project_id=owner; // normalized for the remaining column comparison
 }
 assert.deepEqual(goSnapshot,nodeSnapshot);
 {
 const cleanupDirs=dirs.map((dir,i)=>path.join(tmp,'cleanup-reference-device-'+i));
 for(let i=0;i<dirs.length;i++){
  fs.mkdirSync(cleanupDirs[i]);
  for(const f of ['database.sqlite','.asuopt-synthetic-fixture'])fs.copyFileSync(path.join(dirs[i],f),path.join(cleanupDirs[i],f));
  fs.cpSync(path.join(dirs[i],'dist'),path.join(cleanupDirs[i],'dist'),{recursive:true});
  fs.symlinkSync(path.join(root,'server/node_modules'),path.join(cleanupDirs[i],'node_modules'),'dir');
  fs.cpSync(path.join(dirs[i],'uploads'),path.join(cleanupDirs[i],'uploads'),{recursive:true});
 }
 // All prior write parity is checked before clearing only synthetic copies.
 const before=await snapshot(cleanupDirs[0]);
 try{
  a=await start(process.execPath,[path.join(__dirname,'go_board_compare.cjs'),'--serve-ts',cleanupDirs[0]],{});
  b=await start(binary,['--db',path.join(cleanupDirs[1],'database.sqlite'),'--write-fixture'],{ASUOPT_GO_JWT_SECRET:secret});
  for(const route of ['/api/device-references/clear','/api/devices/clear']){
   await check('DELETE',route,3,undefined,403);
   const legacy=await request(b,'DELETE',route,token(19));assert.equal(legacy.status,200);
   const cleared=legacy.json;
   for(const pid of [1,2]){
    const node=await request(a,'DELETE',scoped(route,pid),token(19));
    assert.equal(node.status,200);assert.equal(node.json.message,cleared.message);
    const owned=key=>before[key].filter(row=>row.project_id===pid).length;
    if(route.includes('references'))assert.deepEqual(node.json.deletedCounts,{references:owned('references'),kip:owned('kips'),zra:owned('zras')});
    else assert.equal(node.json.deletedCount,owned('devices'));
   }
   if(route.includes('references'))assert.deepEqual(cleared.deletedCounts,{references:before.references.length,kip:before.kips.length,zra:before.zras.length});
   else assert.equal(cleared.deletedCount,before.devices.length);
   await check('DELETE',route,19,undefined,200);
  }
 }finally{await stop(a);await stop(b)}
 const after=await snapshot(cleanupDirs[1]);assert.deepEqual(after,await snapshot(cleanupDirs[0]));
 for(const key of ['references','kips','zras','devices','links'])assert.deepEqual(after[key],[]);
 for(const key of ['reviews','timings','versions','remarks','annotations','signals'])assert.deepEqual(after[key],before[key],key);


 const cleanupHash=dir=>fs.readdirSync(path.join(dir,'uploads/documents'),{withFileTypes:true}).filter(f=>f.isFile()).map(f=>f.name).sort().map(f=>[f,crypto.createHash('sha256').update(fs.readFileSync(path.join(dir,'uploads/documents',f))).digest('hex')]);
 for(let i=0;i<dirs.length;i++)assert.deepEqual(cleanupHash(cleanupDirs[i]),cleanupHash(dirs[i]));
 }

 {
 const cleanupDirs=dirs.map((dir,i)=>path.join(tmp,'cleanup-table-'+i));
 for(let i=0;i<dirs.length;i++){
  fs.mkdirSync(cleanupDirs[i]);
  for(const f of ['database.sqlite','.asuopt-synthetic-fixture'])fs.copyFileSync(path.join(dirs[i],f),path.join(cleanupDirs[i],f));
  fs.cpSync(path.join(dirs[i],'dist'),path.join(cleanupDirs[i],'dist'),{recursive:true});
  fs.symlinkSync(path.join(root,'server/node_modules'),path.join(cleanupDirs[i],'node_modules'),'dir');
  fs.cpSync(path.join(dirs[i],'uploads'),path.join(cleanupDirs[i],'uploads'),{recursive:true});
 }
 // Only disposable clones; snapshot normal write parity before exercising table maintenance.
 const before=await snapshot(cleanupDirs[0]);
 try{
  a=await start(process.execPath,[path.join(__dirname,'go_board_compare.cjs'),'--serve-ts',cleanupDirs[0]],{});
  b=await start(binary,['--db',path.join(cleanupDirs[1],'database.sqlite'),'--write-fixture'],{ASUOPT_GO_JWT_SECRET:secret});
  const base='/api/database/tables/';
  await check('DELETE',base+'kips',3,undefined,403);
  for(const name of ['users','projects','device_references'])assert.equal((await request(b,'DELETE',base+name,token(19))).status,409,name);
  assert.equal((await request(b,'DELETE',base+'document_reviews',token(19))).status,400);
  for(const [name,key] of [['kips','kips'],['zras','zras'],['device_references','references'],['device_signals','links'],['signals','signals'],['devices','devices']]){
   const legacy=await request(b,'DELETE',base+name,token(19));assert.equal(legacy.status,200);
   assert.equal(legacy.json.deletedCount,before[key].length);
   for(const pid of [1,2]){
    const node=await request(a,'DELETE',scoped(base+name,pid),token(19));
    assert.equal(node.status,200);assert.equal(node.json.success,true);assert.equal(node.json.message,legacy.json.message);
    assert.equal(node.json.deletedCount,before[key].filter(row=>row.project_id===pid).length);
   }
   const repeat=await check('DELETE',base+name,19,undefined,200);assert.equal(repeat.deletedCount,0);
  }
  for(const name of ['device_type_signals','signal_categories']){await check('DELETE',base+name,19,undefined,200);await check('DELETE',base+name,19,undefined,200);}
 }finally{await stop(a);await stop(b)}
 const after=await snapshot(cleanupDirs[1]);assert.deepEqual(after,await snapshot(cleanupDirs[0]));
 for(const key of ['references','kips','zras','devices','links','signals'])assert.deepEqual(after[key],[]);
 for(const key of ['reviews','timings','versions','remarks','annotations'])assert.deepEqual(after[key],before[key],key);


 const cleanupHash=dir=>fs.readdirSync(path.join(dir,'uploads/documents'),{withFileTypes:true}).filter(f=>f.isFile()).map(f=>f.name).sort().map(f=>[f,crypto.createHash('sha256').update(fs.readFileSync(path.join(dir,'uploads/documents',f))).digest('hex')]);
 for(let i=0;i<dirs.length;i++)assert.deepEqual(cleanupHash(cleanupDirs[i]),cleanupHash(dirs[i]));
 }

 const hashes=dir=>fs.readdirSync(path.join(dir,'uploads/documents'),{withFileTypes:true}).filter(f=>f.isFile()).map(f=>f.name).sort().map(f=>[f,crypto.createHash('sha256').update(fs.readFileSync(path.join(dir,'uploads/documents',f))).digest('hex')]);
 assert.deepEqual(hashes(dirs[0]),hashes(source));assert.deepEqual(hashes(dirs[1]),hashes(source));
 console.log('GO_REVIEW_CLONED_DB_PASS='+count+' equivalent cases and normalized review/timing/version/remark/annotation rows, parallel approvals and immutable PDF SHA');
}
// Independent, empty project fixture: data must flow from CSV through the
// actual Go catalog to assigned signals and downloaded engineering documents.
async function engineeringAcceptance(binary){
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'asuopt-go-engineering-')),server=path.join(tmp,'server');
 let go;
 try{
  fs.mkdirSync(server);fs.mkdirSync(path.join(server,'uploads'));
  fs.cpSync(path.join(root,'server/dist'),path.join(server,'dist'),{recursive:true});
  fs.symlinkSync(path.join(root,'server/node_modules'),path.join(server,'node_modules'),'dir');
  const fixture=await seed(server,0),pid=fixture.projectId;
  const jwt=modules(server).req('jsonwebtoken'),ExcelJS=modules(server).req('exceljs');
  const admin=jwt.sign({id:19},secret,{expiresIn:'24h'}),user=jwt.sign({id:1},secret,{expiresIn:'24h'});
  go=await start(binary,['--db',path.join(server,'database.sqlite'),'--write-fixture','--pdf-worker',path.join(root,'server/src/workers/render_pdf_page.py')],{ASUOPT_GO_JWT_SECRET:secret});
  const json=async(method,url,body,token=admin,status=200)=>{
   const r=await request(go,method,url,token,body);assert.equal(r.status,status,url);return r.json;
  };
  const importCSV=async(kind,csv,n)=>{
   const f=new FormData();f.append('file',new Blob([csv],{type:'text/csv'}),kind+'.csv');
   const preview=await fetch(go.url+'/api/import/analyze',{method:'POST',headers:{Authorization:'Bearer '+admin},body:f});
   assert.equal(preview.status,200,await preview.clone().text());const p=await preview.json();
   assert.equal(p.totalRows,n);
   const route='/api/import/'+kind+(kind==='signal-categories'?'':'?projectId='+pid);
   assert.equal((await json('POST',route,{tempFileName:p.tempFileName})).count,n);
   assert.equal((await json('POST',route,{tempFileName:p.tempFileName})).count,0,'repeat import');
  };
  const kipTag='001-PT',zraTag='002-XV',kipCategory='SYN-PT',zraCategory='SYN-XV';
  await importCSV('kip','Позиционное обозначение ОТХ,Тип прибора,Описание,Схема подключения,Шкала,Количество точек контроля,PLC\n'+kipTag+',Датчик,Давление,'+kipCategory+',0–16 бар,1,PLC-01\n',1);
  await importCSV('zra','Позиция запорной арматуры,Конструктивное исполнение,Описание (ТЕМП),Категория,Условный диаметр трубы DN,Кол-во ответных фитингов,PLC\n'+zraTag+',Клапан,Вода,'+zraCategory+',DN 50,0,PLC-01\n',1);
  await importCSV('signal-categories','Категория;Вид сигнала;Описание сигнала;Тип подключения;Напряжение\n'+kipCategory+';AI;Давление;2-провод;4-20mA\n'+zraCategory+';DO;Открыть;дискретный;24V\n',2);
  const refs=await json('GET','/api/device-references?projectId='+pid,undefined,user);
  const kip=refs.find(r=>r.posDesignation===kipTag),zra=refs.find(r=>r.posDesignation===zraTag);
  assert.equal(refs.length,2);assert.ok(kip&&zra);assert.notEqual(kip.id,zra.id);
  assert.equal(kip.kip.scale,'0–16 бар');assert.equal(kip.kip.controlPoints,1);
  assert.equal(zra.zra.nominalDiameter,'DN 50');assert.equal(zra.zra.fittingsCount,0);
  const assigned=await json('POST','/api/import/assign-signals-all?projectId='+pid,{});assert.equal(assigned.count,2);
  assert.equal((await json('POST','/api/import/assign-signals-all?projectId='+pid,{})).count,0);
  const registry=await json('GET','/api/signals?projectId='+pid+'&filterByProject=true',undefined,user);
  assert.equal(registry.length,2);
  assert.deepEqual(registry.map(x=>[x.name,x.type,x.totalCount]).sort(),[[kipCategory+' - Давление','AI',1],[zraCategory+' - Открыть','DO',1]].sort());
  for(const [ref,name] of [[kip,kipCategory+' - Давление'],[zra,zraCategory+' - Открыть']]){
   const device=await json('GET','/api/devices/'+ref.id,undefined,user);
   assert.equal(device.deviceDesignation,ref.posDesignation);assert.equal(device.projectId,pid);
   const signals=await json('GET','/api/signals/device/'+ref.id,undefined,user);
   assert.equal(signals.length,1);assert.equal(signals[0].signal.name,name);assert.equal(signals[0].count,1);
  }
  const bytes=async(route,body)=>{
   const r=await fetch(go.url+route,{method:'POST',headers:{Authorization:'Bearer '+user,'Content-Type':'application/json'},body:JSON.stringify(body)});
   assert.equal(r.status,200,await r.clone().text());assert.match(r.headers.get('content-disposition'),/^attachment;/);
   return Buffer.from(await r.arrayBuffer());
  };
  const columns={columns:['device','name','type','count'],include_plc:true};
  const book=new ExcelJS.Workbook();await book.xlsx.load(await bytes('/api/exports/signals',columns));
  const sheet=book.getWorksheet('Сигналы устройств');assert.equal(sheet.rowCount,3);
  const rows=[2,3].map(i=>sheet.getRow(i).values.slice(1));
  assert.deepEqual(rows.sort(),[[kipTag,kipCategory+' - Давление','AI',1,'PLC-01'],[zraTag,zraCategory+' - Открыть','DO',1,'PLC-01']].sort());
  const pdfText=b=>require('child_process').execFileSync('python3',['-c','import sys,fitz;d=fitz.open("pdf",sys.stdin.buffer.read());print("".join(p.get_text() for p in d))'],{input:b,encoding:'utf8'});
  const signalPDF=pdfText(await bytes('/api/exports/signals/pdf',columns));
  for(const row of rows)for(const cell of row)assert.ok(signalPDF.includes(String(cell)),String(cell));
  // The React export form uses the actual read API to build {device,kip,zra}.
  const kp=await json('GET','/api/kip?projectId='+pid,undefined,user),zr=await json('GET','/api/zra?projectId='+pid,undefined,user);
  const devices=refs.map(device=>({device,kip:kp.find(k=>k.deviceReferenceId===device.id),zra:zr.find(z=>z.deviceReferenceId===device.id)}));
  for(const format of ['pdf','word']){
   const b=await bytes('/api/exports/questionnaire',{devices,format,projectId:pid});
   const out=format==='pdf'?pdfText(b):require('child_process').execFileSync('python3',['-c','import sys,io,zipfile,xml.etree.ElementTree as E;z=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read()));r=E.fromstring(z.read("word/document.xml"));print("\\n".join(t.text or "" for t in r.iter("{http://schemas.openxmlformats.org/wordprocessingml/2006/main}t")))'],{input:b,encoding:'utf8'});
   for(const value of [kipTag,zraTag,'Шкала: 0–16 бар','Контрольные точки: 1','Номинальный диаметр: DN 50','Количество фитингов: 0','PLC-01'])assert.ok(out.includes(value),format+': '+value);
  }
  console.log('GO_ENGINEERING_ACCEPTANCE_PASS=CSV preview/import/repeat, KIP/ZRA, assigned AI/DO, registry, XLSX/PDF and questionnaire PDF/DOCX; actual imported values and zero preserved');
 }finally{await stop(go);fs.rmSync(tmp,{recursive:true,force:true})}
}
async function main(){
 const binary=path.resolve(process.argv[2]||'backend-go/asuopt-go');
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'asuopt-go-contract-')),server=path.join(tmp,'server');fs.mkdirSync(server);
 fs.cpSync(path.join(root,'server/dist'),path.join(server,'dist'),{recursive:true});fs.symlinkSync(path.join(root,'server/node_modules'),path.join(server,'node_modules'),'dir');
 let ts,go;
 try{
  const fixture=await seed(server,100,{inactiveUser:20,projectsFixture:true}),jwt=modules(server).req('jsonwebtoken');
  await reviewParity(binary,tmp,server,jwt);
  await engineeringAcceptance(binary);
  const token=jwt.sign({id:1},secret,{expiresIn:'24h'}),reviewer=jwt.sign({id:3},secret,{expiresIn:'24h'});
  ts=await start(process.execPath,[path.join(__dirname,'go_board_compare.cjs'),'--serve-ts',server],{});
  go=await start(binary,['--db',path.join(server,'database.sqlite'),'--connections','4','--write-fixture','--pdf-worker',path.join(root,'server/src/workers/render_pdf_page.py')],{ASUOPT_GO_JWT_SECRET:secret});
  let count=0;
  async function same(method,route,tok=token,body){
   const a=await request(ts,method,route,tok,body),b=await request(go,method,route,tok,body);
   assert.equal(b.status,a.status,route);
   if(a.status>=400){if(a.json.error)assert.equal(b.json.error.code,a.json.error.code,route);else assert.deepEqual(b.json,a.json,route)}
   else if(route.includes('/control-board'))compare(a.json,b.json);
   else assert.deepEqual(b.json,sharedFields(a.json),route);
   count++;
  }
  await same('GET','/api/auth/me');await same('GET','/api/auth/me',reviewer);await same('POST','/api/auth/logout');
  await same('GET','/api/database/tables',jwt.sign({id:19},secret,{expiresIn:'24h'}));
  await same('GET','/api/database/tables',reviewer);
  // Go-only read-only snapshot of the actual synthetic model fixture.
  const snapshotURL='/api/projects/'+fixture.projectId+'/impact-snapshot';
  const beforeSnapshot=require('crypto').createHash('sha256').update(fs.readFileSync(path.join(server,'database.sqlite'))).digest('hex');
  const snap=await request(go,'GET',snapshotURL,token),repeat=await request(go,'GET',snapshotURL,token),foreignSnap=await request(go,'GET','/api/projects/2/impact-snapshot',token);
  assert.equal(snap.status,200);assert.equal(repeat.status,200);assert.equal(foreignSnap.status,200);
  assert.equal(snap.json.schema,1);assert.equal(snap.json.partial,true);assert.equal(snap.json.snapshot.projectId,fixture.projectId);
  assert.equal(snap.json.snapshot.id,repeat.json.snapshot.id);assert.deepEqual(snap.json.snapshot.objects,repeat.json.snapshot.objects);
  const objs=snap.json.snapshot.objects;
  assert.ok(objs.some(o=>o.key.kind==='physical_instance'&&o.fields.tag==='P-101'&&o.fields.cabinet==='CAB-1'));
  assert.ok(objs.some(o=>o.key.kind==='device_reference'&&o.fields.tag==='P-101'&&!('cabinet' in o.fields)));
  assert.ok(objs.some(o=>o.key.kind==='signal_assignment'&&o.fields.reference==='2'&&o.fields.quantity==='3'));
  assert.ok(!objs.some(o=>o.fields.tag==='P-201'||o.fields.tag==='XT-ARCHIVE'));
  assert.ok(foreignSnap.json.snapshot.objects.some(o=>o.key.kind==='physical_instance'&&o.fields.tag==='P-201'));
  assert.equal((await request(go,'GET',snapshotURL,null)).status,401);
  assert.equal((await request(go,'GET','/api/projects/999999/impact-snapshot',token)).status,404);
  assert.equal(require('crypto').createHash('sha256').update(fs.readFileSync(path.join(server,'database.sqlite'))).digest('hex'),beforeSnapshot);
  console.log('GO_IMPACT_SNAPSHOT_PASS: project-scoped typed registry, stable read-only content ID, no database changes');
  const previewURL='/api/projects/'+fixture.projectId+'/impact-preview';
  const identical=await request(go,'POST',previewURL,token,{baseline:snap.json});
  assert.equal(identical.status,200);assert.equal(identical.json.preview.identical,true);
  const changedDevice=objs.find(o=>o.key.kind==='physical_instance'&&o.fields.tag==='P-101');
  assert.equal((await request(go,'PUT','/api/devices/'+changedDevice.key.id,token,{cabinetName:'CAB-2'})).status,200);
  const previewBefore=require('crypto').createHash('sha256').update(fs.readFileSync(path.join(server,'database.sqlite'))).digest('hex');
  const preview=await request(go,'POST',previewURL,token,{baseline:snap.json});
  assert.equal(preview.status,200);assert.equal(preview.json.preview.identical,false);
  assert.equal(preview.json.preview.result.changes.length,1);
  assert.equal(preview.json.preview.result.changes[0].field,'cabinet');
  assert.equal(preview.json.preview.result.counts.clear,0);
  assert.equal(preview.json.preview.result.counts.incomplete,100);
  const links=[{id:'old',projectId:fixture.projectId,documentId:1,versionId:1,object:changedDevice.key,field:'cabinet',scope:'CAB-1',evidence:'лист 1',confirmed:true},{id:'new',projectId:fixture.projectId,documentId:2,versionId:6,object:changedDevice.key,field:'cabinet',scope:'CAB-2',evidence:'лист 2',confirmed:true}];
  const linked=await request(go,'POST',previewURL,token,{baseline:snap.json,links});
  assert.equal(linked.status,200);assert.equal(linked.json.evidenceSource,'manual_unpersisted');
  assert.equal(linked.json.preview.result.counts.review,1);assert.equal(linked.json.preview.result.counts.incomplete,99);
  assert.equal(linked.json.preview.result.rows[0].causes[0].links[0].versionId,1);
  assert.equal((await request(go,'POST',previewURL,null,{baseline:snap.json})).status,401);
  assert.equal(require('crypto').createHash('sha256').update(fs.readFileSync(path.join(server,'database.sqlite'))).digest('hex'),previewBefore);
  assert.equal((await request(go,'PUT','/api/devices/'+changedDevice.key.id,token,{cabinetName:'CAB-1'})).status,200);
  console.log('GO_IMPACT_PREVIEW_PASS: real synthetic registry delta, historical/current manual evidence, no clear without coverage, no DB writes by preview');
  const anonymousTables=await request(go,'GET','/api/database/tables',null);
  assert.equal(anonymousTables.status,401);
  const adminToken=jwt.sign({id:19},secret,{expiresIn:'24h'});
  await same('GET','/api/import/stats',adminToken);
  await same('GET','/api/import/stats',reviewer);
  const csvCases=['name,type\nPT-1,AI\nPT-2,DI\nPT-3,AO\nPT-4,DO\n','Название;Описание\r\nКИП;"значение; единица"\r\n','name,type\n"PT,1",AI\n','name,type\n',''];
  async function analyzeCsv(backend,bytes){
   const form=new FormData();form.append('file',new Blob([bytes],{type:'text/csv'}),'synthetic.csv');
   const res=await fetch(backend.url+'/api/import/analyze',{method:'POST',headers:{Authorization:'Bearer '+adminToken},body:form});
   assert.equal(res.status,200,await res.clone().text());const result=await res.json();
   assert.equal(path.basename(result.tempFileName),result.tempFileName);
   const stored=fs.readFileSync(path.join(server,'uploads',result.tempFileName),'utf8');assert.equal(stored,bytes);
   delete result.tempFileName;return result;
  }
  for(const raw of csvCases)assert.deepEqual(await analyzeCsv(go,raw),await analyzeCsv(ts,raw));
  await same('POST','/api/import/analyze',reviewer);
  const missingCSV=await request(go,'POST','/api/import/analyze',adminToken);
  assert.equal(missingCSV.status,400);
  const ExcelJS=modules(server).req('exceljs');
  async function deviceWorkbook(s){
   const res=await fetch(s.url+'/api/exports/excel',{headers:{Authorization:'Bearer '+token}});
   assert.equal(res.status,200);assert.equal(res.headers.get('content-disposition'),'attachment; filename=devices.xlsx');
   const book=new ExcelJS.Workbook();await book.xlsx.load(Buffer.from(await res.arrayBuffer()));
   const sheet=book.getWorksheet('Список устройств');assert.ok(sheet);assert.equal(sheet.getRow(1).font.bold,true);
   return sheet.getSheetValues().map(row=>row&&Array.from(row,cell=>cell??null));
  }
  assert.deepEqual(await deviceWorkbook(go),await deviceWorkbook(ts));
  async function signalWorkbook(s,body){
   const res=await fetch(s.url+(s===ts?scoped('/api/exports/signals'):'/api/exports/signals'),{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
   assert.equal(res.status,200);assert.match(res.headers.get('content-disposition'),/^attachment; filename=signals_export_\d{4}-\d{2}-\d{2}\.xlsx$/);
   const book=new ExcelJS.Workbook();await book.xlsx.load(Buffer.from(await res.arrayBuffer()));
   const sheet=book.getWorksheet('Сигналы устройств');assert.ok(sheet);assert.equal(sheet.getRow(1).font.bold,true);assert.ok(sheet.autoFilter);
   return sheet.getSheetValues().map(row=>row&&Array.from(row,cell=>cell??null));
  }
  for(const body of [{columns:['name','type','count']},{columns:['device','deviceType','voltage','description','category','connectionType'],include_plc:true},{columns:['count'],include_plc:true},{columns:[],include_plc:true}]){
   assert.deepEqual(await signalWorkbook(go,body),await signalWorkbook(ts,body));
  }

  const pdfBody={columns:['name','type','count'],include_plc:true};
  const pdfRes=await fetch(go.url+'/api/exports/signals/pdf',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(pdfBody)});
  assert.equal(pdfRes.status,200);assert.equal(pdfRes.headers.get('content-type'),'application/pdf');
  assert.match(pdfRes.headers.get('content-disposition'),/^attachment; filename=signals_export_\d{4}-\d{2}-\d{2}\.pdf$/);
  const pdfBytes=Buffer.from(await pdfRes.arrayBuffer());
  const extracted=require('child_process').execFileSync('python3',['-c','import sys,fitz; d=fitz.open("pdf",sys.stdin.buffer.read());print("".join(p.get_text() for p in d))'],{input:pdfBytes,encoding:'utf8'});
  assert.ok(extracted.includes('Экспорт сигналов устройств'));
  assert.ok(extracted.includes('Название сигнала'));
  assert.ok(extracted.includes('ПЛК'));
  const expectedRows=await signalWorkbook(ts,pdfBody);
  for(const row of expectedRows.slice(2)) for(const val of row||[]) if(val!==null&&val!=='') assert.ok(extracted.includes(String(val)),String(val));
  assert.equal((await request(go,'POST','/api/exports/signals/pdf',token,{columns:[]})).status,400);
  assert.equal((await request(go,'POST','/api/exports/signals/pdf',null,pdfBody)).status,401);

  const questionnaireDevices=[{device:{posDesignation:'001',description:'Датчик <тест> &'},kip:{scale:'−40…+120 °C',note:false,id:123}},{device:{equipmentCode:'002'},zra:{nominalDiameter:'DN 50',pressureRating:'PN 16',fittingsCount:0}}];
  for(const format of ['pdf','word'])for(const projectId of [undefined,1]){
   const body={devices:questionnaireDevices,format,projectId};
   const res=await fetch(go.url+'/api/exports/questionnaire',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
   assert.equal(res.status,200);assert.match(res.headers.get('content-disposition'),format==='pdf'?/\.pdf$/:/\.docx$/);
   const bytes=Buffer.from(await res.arrayBuffer());
   const extract=format==='pdf'?'import sys,fitz;d=fitz.open("pdf",sys.stdin.buffer.read());print("".join(p.get_text() for p in d))':'import sys,io,zipfile,xml.etree.ElementTree as E;z=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read()));r=E.fromstring(z.read("word/document.xml"));print("\\n".join(t.text or "" for t in r.iter("{http://schemas.openxmlformats.org/wordprocessingml/2006/main}t")))';
   const output=require('child_process').execFileSync('python3',['-c',extract],{input:bytes,encoding:'utf8'});
   for(const str of ['Устройство 1: 001','Датчик <тест> &','Шкала: −40…+120 °C','Примечание: false','Устройство 2: 002','Номинальный диаметр: DN 50','Номинальное давление: PN 16','Количество фитингов: 0'])assert.ok(output.includes(str),str);
   assert.ok(!output.includes('id: 123'));
  }
  assert.equal((await request(go,'POST','/api/exports/questionnaire',token,{format:'word'})).status,400);
  assert.equal((await request(go,'POST','/api/exports/questionnaire',token,{devices:[],format:'other'})).status,400);
  assert.equal((await request(go,'POST','/api/exports/questionnaire',null,{devices:[],format:'word'})).status,401);
  const p=fixture.projectId;
  async function read(backend,url,status=200){
   const response=await request(backend,'GET',url,token);
   assert.equal(response.status,status,url);
   return response.json;
  }
  for(const route of ['/api/signals','/api/signals/summary','/api/signals/type/AI','/api/signals/device/1',
    '/api/device-type-signals/unique-device-types','/api/device-type-signals/unique-device-types-reference',
    '/api/device-type-signals/summary'])await read(ts,route,400);

  // Project 1 owns every seed definition. Legacy unscoped filtering must
  // still return all of these, including the two unassigned definitions.
  for(const q of ['', '?type=AI','?q=pressure','?q=4-20mA','?limit=1&offset=1&sort=totalCount&order=desc','?offset=1','?q=missing']){
   const route='/api/signals'+q;
   assert.deepEqual(await read(go,route),sharedFields(await read(ts,scoped(route))));
  }
  for(const type of ['AI','AO','DI','DO','unknown']){
   const route='/api/signals/type/'+type;
   assert.deepEqual(await read(go,route),sharedFields(await read(ts,scoped(route))));
  }
  await same('GET','/api/signals?projectId=1&limit=0');
  await same('GET','/api/signals?projectId=1');
  await same('GET','/api/signals?projectId=1&filterByProject=true');
  const filtered='/api/signals?filterByProject=true';
  assert.deepEqual((await read(go,scoped(filtered,2))).map(row=>row.id),[1]);
  assert.deepEqual(await read(ts,scoped(filtered,2)),[]);
  assert.deepEqual(await read(ts,'/api/signals?projectId=2'),[]);
  assert.deepEqual((await read(go,'/api/signals?projectId=2')).map(row=>row.id),[1,4,2,3]);
  for(const route of [filtered,'/api/signals/summary','/api/device-type-signals/unique-device-types-reference']){
   await read(ts,scoped(route,99999),404);
   assert.deepEqual(await read(go,scoped(route,99999)),[]);
  }
  assert.deepEqual(await read(go,'/api/signals/summary'),totals(3,1,2,5));
  assert.deepEqual(await read(go,'/api/signals/summary?projectId=1'),totals(1,null,3,null));
  assert.deepEqual(await read(go,'/api/signals/summary?projectId=2'),totals(2,null,null,null));
  assert.deepEqual(await read(ts,'/api/signals/summary?projectId=1'),totals(3,null,3,null));
  assert.deepEqual(await read(ts,'/api/signals/summary?projectId=2'),[]);
  // Public reference 4 resolves to physical device 1. Reference 1 is archived.
  const byDevice='/api/signals/device/';
  for(const [ref,device] of [[4,1],[2,2],[3,3]]){
   const rows=sharedFields(await read(ts,scoped(byDevice+ref)));
   for(const row of rows)assert.equal(row.deviceId,ref);
   assert.deepEqual(rows.map(row=>({...row,deviceId:device})),await read(go,byDevice+device));
  }
  assert.deepEqual(await read(ts,scoped(byDevice+1,2)),[]);
  await read(ts,scoped(byDevice+1),404);
  for(const id of [4,5])assert.deepEqual(await read(go,byDevice+id),[]);
  for(const id of [5,99999])await read(ts,scoped(byDevice+id),404);
  await read(go,byDevice+99999,404);
  const unique='/api/device-type-signals/unique-device-types';
  for(const [route,expected] of [[unique,['Motor']],[unique+'-reference',['Other','Synthetic']]]){
   assert.deepEqual(await read(go,route),expected);
   assert.deepEqual(await read(ts,scoped(route)),expected);
  }
  for(const project of [1,2])await same('GET',scoped(unique+'-reference',project));
  const byType='/api/device-type-signals/summary';
  function expectCounts(body,expected){
   const rows=expected.map(([deviceType,deviceCount,aiCount,diCount])=>({deviceType,deviceCount,aiCount,diCount,aoCount:0,doCount:0}));
   const sum=key=>rows.reduce((n,row)=>n+row[key],0);
   assert.deepEqual(body,{deviceTypeSignals:rows,summary:{totalAI:sum('aiCount'),totalDI:sum('diCount'),totalAO:0,totalDO:0,
    totalDevices:sum('deviceCount'),totalSignals:sum('aiCount')+sum('diCount')}});
  }
  expectCounts(await read(ts,scoped(byType)),[['Other',1,2,0],['Synthetic',2,1,3]]);
  expectCounts(await read(ts,scoped(byType,2)),[['Synthetic',1,0,0]]);
  await read(ts,scoped(byType,99999),404);
  expectCounts(await read(go,scoped(byType)),[['Other',1,0,0],['Synthetic',2,1,3]]);
  expectCounts(await read(go,scoped(byType,2)),[['Synthetic',1,2,0]]);
  expectCounts(await read(go,scoped(byType,99999)),[]);
  const typesSummary=await request(go,'GET','/api/device-type-signals/summary',token);
  assert.equal(typesSummary.status,200);
  assert.deepEqual(typesSummary.json,{deviceTypeSignals:[
   {deviceType:'Other',deviceCount:1,aiCount:0,aoCount:0,diCount:0,doCount:0},
   {deviceType:'Synthetic',deviceCount:3,aiCount:3,aoCount:0,diCount:3,doCount:0}
  ],summary:{totalAI:3,totalAO:0,totalDI:3,totalDO:0,totalSignals:6,totalDevices:4}});
  for(const catalog of ['kip','zra']){
   await same('GET','/api/'+catalog);
   for(const id of [1,99999])await same('GET','/api/'+catalog+'/'+id);
   const all=await request(go,'GET','/api/'+catalog,token);
   assert.equal(all.status,200);
   for(const project of [1,2,99999]){
    const filtered=await request(go,'GET','/api/'+catalog+'?projectId='+project,token);
    assert.equal(filtered.status,200);
    assert.deepEqual(filtered.json,all.json.filter(x=>x.deviceReference?.projectId===project));
   }
  }
  for(const q of ['', '?projectId=1','?projectId=2','?q=Sensor','?limit=1&offset=0','?limit=2&offset=1&sort=posDesignation&order=desc','?offset=1','?projectId=99999'])await same('GET','/api/device-references'+q);
  for(const id of [1,2,3,99999])await same('GET','/api/device-references/'+id);
  const byIds='/api/device-references/by-ids';
  for(const [project,ids,status,legacyStatus] of [[2,[1],200,200],[1,[2,3],200,200],[1,[2,1],404,200],[1,[99999],404,200],[2,[1,1],400,200],[1,[],400,400]]){
   const left=await request(ts,'POST',scoped(byIds,project),token,{ids});
   const right=await request(go,'POST',byIds,token,{ids});
   assert.equal(left.status,status);assert.equal(right.status,legacyStatus);
   if(status===200)assert.deepEqual(sharedFields(left.json),right.json);
   else if(legacyStatus===200)assert.deepEqual(right.json.map(d=>d.reference.id).sort(),[...new Set(ids.filter(id=>id!==99999))].sort());
  }
  for(const q of ['?query=XT','?query=BENCH','?query=P-101','?query=missing',''])await same('GET','/api/device-references/search'+q);
  for(const q of ['', '?projectId=1','?projectId=2','?q=Sensor','?deviceType=Synthetic','?maxNodes=1','?q=missing','?projectId=99999'])await same('GET','/api/device-references/tree'+q);
  for(const q of ['', '?projectId=1','?projectId=2','?page=2&limit=1','?projectId=99999'])await same('GET','/api/devices'+q);
  for(const q of ['?query=P-101','?query=Motor&projectId=1','?query=missing','?query=SYS&page=2&limit=1',''])await same('GET','/api/devices/search'+q);
  for(const id of [1,2,3,99999])await same('GET','/api/devices/'+id);
  for(const q of ['', '?projectId=1','?projectId=2','?projectId=99999','?lazy=false','?lazy=false&projectId=1'])await same('GET','/api/devices/tree'+q);
  for(const id of [1,2,3,99999])for(const q of ['', '?lazy=false','?projectId=2'])await same('GET','/api/devices/'+id+'/children'+q);
  for(const page of [1,2,3])await same('GET','/api/documents/page?projectId='+p+'&pageSize=50&page='+page);
  await same('GET','/api/documents/review-users');
  for(const project of [p,2,99999])await same('GET','/api/documents?projectId='+project);
  await same('GET','/api/documents');
  for(const doc of [1,41,53,100,99999])await same('GET','/api/documents/'+doc+'/remarks');
  for(const [doc,version,page] of [[1,1,1],[1,3,1],[1,1,2],[41,123,1],[53,159,1],[1,4,1],[1,1,0]])await same('GET','/api/documents/'+doc+'/versions/'+version+'/pages/'+page+'/annotations');
  for(const doc of [1,41,53,100]){
   await same('GET','/api/documents/'+doc);
   await same('GET','/api/documents/'+doc+'/versions');
  }
  for(const [doc,version] of [[1,1],[1,3],[41,123],[53,159],[1,99999]])await same('GET','/api/documents/'+doc+'/versions/'+version+'/review');
  for(const filter of ['', '&mine=1','&overdue=1','&status=draft','&status=in_review','&status=returned','&status=approved','&page=2','&page=999999'])
   await same('GET','/api/documents/control-board-page?projectId='+p+'&date=2026-12-05&pageSize=50'+filter,reviewer);
  for(const project of [p,2,99999])await same('GET','/api/documents/control-board?projectId='+project+'&date=2026-12-05');
  await same('GET','/api/documents/control-board?projectId=1&date=invalid');
  for(const [doc,comparison] of [[1,1],[1,2],[1,3],[2,1],[1,99999]])await same('GET','/api/documents/'+doc+'/comparisons/'+comparison);
  for(const [doc,version] of [[1,1],[1,2],[1,3],[2,4],[1,99999]])await same('GET','/api/documents/'+doc+'/versions/'+version+'/comparison');
  await same('GET','/api/documents/999999');
  await same('GET','/api/documents/page?projectId=1&pageSize=101');
  await same('GET','/api/documents/control-board-page?projectId=99999');
  await same('GET','/api/auth/me',null);
  const expired=jwt.sign({id:1},secret,{expiresIn:-1});await same('GET','/api/auth/me',expired);
  const missing=jwt.sign({id:99999},secret,{expiresIn:'24h'});await same('GET','/api/auth/me',missing);
  // New foundation deliberately requires exp, as all real TS login tokens have 24h expiry.
  const noExpiry=await request(go,'GET','/api/auth/me',jwt.sign({id:1},secret));assert.equal(noExpiry.status,401);
  // Verify project contracts including server filtering and stats, and that templates are omitted.
  for(const q of ['','?sort=name&order=asc','?limit=1&offset=1&sort=name&order=asc','?q=Archive&sort=code','?q=fixture','?limit=501','?sort=invalid'])
   await same('GET','/api/projects'+q);
  await same('GET','/api/projects/1');await same('GET','/api/projects/2');await same('GET','/api/projects/2/stats');await same('GET','/api/projects/999999');
  // New project operations: equivalent metadata and actual persisted side effects (paired synthetic rows).
  const tsBody={name:'Synthetic TS project',description:'Fixture project',code:'TS-NEW',settings:{mode:'test',number:2}};
  const goBody={...tsBody,name:'Synthetic Go project',code:'GO-NEW'};
  const tsProject=await request(ts,'POST','/api/projects',token,tsBody),goProject=await request(go,'POST','/api/projects',token,goBody);
  assert.equal(tsProject.status,201);assert.equal(goProject.status,201);
  function stableProject(j){const x={...j};for(const k of ['id','name','code','createdAt','updatedAt'])delete x[k];return x;}
  // Read-back is the canonical persisted shape; created response also carries the same business fields.
  for(const field of ['description','status','settings'])assert.equal(tsProject.json[field],goProject.json[field],field);
  const tsID=tsProject.json.id,goID=goProject.json.id;
  const tDetail=await request(ts,'GET','/api/projects/'+tsID,token),gDetail=await request(go,'GET','/api/projects/'+goID,token);
  assert.deepEqual(stableProject(tDetail.json),stableProject(gDetail.json));
  await same('GET','/api/projects/'+tsID);await same('GET','/api/projects/'+goID);
  await same('POST','/api/projects',token,{name:'Duplicate',code:'GO-NEW'});
  await same('POST','/api/projects',token,{name:'',code:'INVALID'});
  const patch={description:null,status:'active',settings:{changed:true}};
  const updTS=await request(ts,'PUT','/api/projects/'+tsID,token,patch),updGO=await request(go,'PUT','/api/projects/'+goID,token,patch);
  assert.equal(updTS.status,200);assert.equal(updGO.status,200);
  assert.deepEqual(stableProject(updTS.json),stableProject(updGO.json));
  await same('GET','/api/projects/'+goID);await same('GET','/api/projects/'+tsID);
  await same('PUT','/api/projects/'+goID,token,{status:'not-valid'});
  const copyTS=await request(ts,'POST','/api/projects/1/copy',token,{name:'TS copy',code:'TS-COPY'});
  const copyGO=await request(go,'POST','/api/projects/1/copy',token,{name:'Go copy',code:'GO-COPY'});
  assert.equal(copyTS.status,201);assert.equal(copyGO.status,201);
  const ct=await request(ts,'GET','/api/projects/'+copyTS.json.id,token),cg=await request(go,'GET','/api/projects/'+copyGO.json.id,token);
  assert.equal(ct.json.deviceCount,3);assert.equal(cg.json.deviceCount,0);
  assert.deepEqual({...stableProject(ct.json),deviceCount:0},stableProject(cg.json));
  assert.deepEqual(await read(ts,scoped('/api/signals/summary',ct.json.id)),totals(3,null,3,null));
  await same('GET','/api/projects/'+copyGO.json.id);
  await same('POST','/api/projects/999999/copy',token,{name:'Copy',code:'MISSING-SOURCE'});
  // Export the same source project including its device; timestamps differ only at export time.
  const et=await request(ts,'GET','/api/projects/1/export',token),eg=await request(go,'GET','/api/projects/1/export',token);
  assert.equal(et.status,200);assert.equal(eg.status,200);assert(et.disposition.includes('BENCH_export.json'));assert(eg.disposition.includes('BENCH_export.json'));
  delete et.json.exportedAt;delete eg.json.exportedAt;assert.deepEqual(eg.json,et.json);
  const archivedTS=await request(ts,'DELETE','/api/projects/'+copyTS.json.id,token),archivedGO=await request(go,'DELETE','/api/projects/'+copyGO.json.id,token);
  assert.deepEqual(archivedTS.json,archivedGO.json);assert.equal(archivedGO.status,200);
  const archived=await request(ts,'GET','/api/projects/'+copyGO.json.id,token);assert.equal(archived.json.status,'archived');
  const removeTS=await request(ts,'DELETE','/api/projects/'+tsID+'?force=true',token),removeGO=await request(go,'DELETE','/api/projects/'+goID+'?force=true',token);
  assert.equal(removeTS.status,200);assert.deepEqual(removeTS.json,removeGO.json);
  await same('GET','/api/projects/'+goID);await same('GET','/api/projects/'+tsID);
  await same('DELETE','/api/projects/1?force=true'); // existing device must block
  await same('DELETE','/api/projects/5?force=true'); // default project protected
  await same('DELETE','/api/projects/999999?force=true');
  // New accounts created by either backend must be usable by the other one,
  // with the actual bcrypt/SQLite/JWT implementations.
  const tsCredentials={username:'contract-ts-user',email:'contract-ts@example.test',password:'Synthetic-Password-2026!'};
  const goCredentials={username:'contract-go-user',email:'contract-go@example.test',password:'Synthetic-Password-2026!'};
  const tsCreated=await request(ts,'POST','/api/auth/register',null,tsCredentials);assert.equal(tsCreated.status,201);
  const goCreated=await request(go,'POST','/api/auth/register',null,goCredentials);assert.equal(goCreated.status,201);
  assert.equal(goCreated.json.user.role,'user');assert.equal(goCreated.json.user.isActive,true);
  assert.equal(goCreated.json.user.password,undefined);
  for(const c of [tsCredentials,goCredentials]){
   const left=await request(ts,'POST','/api/auth/login',null,c),right=await request(go,'POST','/api/auth/login',null,c);
   assert.equal(left.status,200);assert.equal(right.status,200);assert.deepEqual(left.json.user,right.json.user);
   const a=jwt.verify(left.json.token,secret),b=jwt.verify(right.json.token,secret);
   for(const key of ['id','username','email','role'])assert.equal(a[key],b[key]);
   assert.equal(b.exp-b.iat,86400);
   await same('GET','/api/auth/me',left.json.token);await same('GET','/api/auth/me',right.json.token);
  }
  await same('POST','/api/auth/login',null,{username:tsCredentials.username,password:'incorrect-synthetic-password'});
  await same('POST','/api/auth/login',null,{username:'bench-user-20',password:'synthetic-only'});
  await same('POST','/api/auth/register',null,goCredentials);
  await same('POST','/api/auth/register',null,{username:'another',email:'not-email',password:'Synthetic-password'});
  const readonly=await start(binary,['--db',path.join(server,'database.sqlite')],{ASUOPT_GO_JWT_SECRET:secret});
  try{const denied=await request(readonly,'POST','/api/auth/register',null,{...goCredentials,username:'readonly-denied'});assert.equal(denied.status,503);const deniedProject=await request(readonly,'POST','/api/projects',token,goBody);assert.equal(deniedProject.status,503);const deniedReview=await request(readonly,'PUT','/api/documents/1/versions/3/review',token,{});assert.equal(deniedReview.status,503)}finally{await stop(readonly)}
  // Isolated rate-limit check; no external service or credentials.
  let limited=false;
  for(let i=0;i<51;i++){const hit=await request(go,'GET','/api/auth/me',token);if(hit.status===429){limited=true;assert.equal(hit.json.error.code,'RATE_LIMIT');break}}
  assert(limited,'auth rate limit must apply');
  console.log('GO_BACKEND_CONTRACT_PASS='+count+' equivalent cases; cross-login/register, project mutations/export, read-only guard, expiry and auth limiter verified');
 }finally{await stop(go);await stop(ts);fs.rmSync(tmp,{recursive:true,force:true})}
}
main().catch(e=>{console.error(e);process.exitCode=1});

