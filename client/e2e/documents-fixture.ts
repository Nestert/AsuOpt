import type { DocumentDto,DocumentVersionDto,ComparisonDto } from '../../server/src/contracts/documents';
const stamp='2026-09-30T10:00:00.000Z';
export function multipartFields(text:string,contentType:string):Record<string,unknown> {
  const boundary=contentType.split('boundary=')[1]?.replace(/^"|"$/g,'');if(!boundary)return {};
  const result:Record<string,unknown>={};
  for(const part of text.split(`--${boundary}`)){
    const separator=part.indexOf('\r\n\r\n');if(separator<0)continue;
    const header=part.slice(0,separator),name=header.match(/name="([^"]+)"/)?.[1];if(!name)continue;
    const value=part.slice(separator+4).replace(/\r\n$/,''),filename=header.match(/filename="([^"]+)"/)?.[1];
    result[name]=filename?{filename,size:Buffer.byteLength(value),mimeType:header.match(/Content-Type: (.+)/i)?.[1]}:value;
  }
  return result;
}
export function documentsFixture() {
  const versions=new Map<number,DocumentVersionDto[]>(),documents:DocumentDto[]=[],reports=new Map<number,ComparisonDto>(),polls=new Map<number,number>();let nextDocument=1000,nextVersion=10000,nextComparison=100;
  const version=(id:number,documentId:number,number:number):DocumentVersionDto=>({id,documentId,versionNumber:number,filename:'0001 Чертёж.pdf',mimeType:'application/pdf',fileSize:100,changeComment:number===1?'Первая версия':'30.09.2026 · исправление',uploadedBy:1,createdAt:stamp,comparisonId:number===2?5:null,comparisonStatus:number===2?'PARTIAL':null});
  for(let index=0;index<31;index++){
    const id=index===0?5:100+index,items=index===0?[version(9,id,2),version(7,id,1)]:[version(1000+index,id,1)];versions.set(id,items);
    documents.push({id,projectId:1,name:index===0?'PDF 0001':index===1?'0002-ДЛИННОЕ-НАЗВАНИЕ-ДОКУМЕНТА-ЧЕРТЁЖ-ОБОРУДОВАНИЯ-СТАНЦИИ-001':`Документ ${String(index+1).padStart(4,'0')}`,description:'Документ с версиями и инженерными параметрами 24 В, 4–20 мА',createdBy:1,createdAt:stamp,updatedAt:stamp,versionCount:items.length,latestVersion:items[0]});
  }
  const other=version(800,500,1);versions.set(500,[other]);documents.push({id:500,projectId:2,name:'Независимый документ',description:'Документ второго проекта',createdBy:1,createdAt:stamp,updatedAt:stamp,versionCount:1,latestVersion:other});
  const partial:ComparisonDto={id:5,documentId:5,baseVersionId:7,targetVersionId:9,status:'PARTIAL',createdAt:stamp,startedAt:stamp,finishedAt:stamp,baseVersion:{id:7,versionNumber:1,filename:'0001 Чертёж.pdf'},targetVersion:{id:9,versionNumber:2,filename:'0001 Чертёж.pdf'},job:{id:'comparison-job',status:'completed',stage:'completed',completed:2,total:2},warnings:['Страница 2: возможно скан. OCR не выполнялся.'],reportText:'Сравнение частичное',reportJson:{pageCount:2,comparedPages:1,partialPages:0,unavailablePages:1,changedPages:1,diffs:[{page:1,status:'compared',changed:true,baseText:'30.09.2026\n24 В\n0001',targetText:'01.10.2026\n25 В\n0001',added:['25 В'],removed:['24 В'],reordered:false},{page:2,status:'unavailable',changed:null,baseText:'Штамп 24 В',targetText:'',added:[],removed:[],reordered:false}]}};
  reports.set(5,partial);
  const error=(status:number,message:string,code='DOCUMENT_NOT_FOUND')=>({status,result:{error:{message,code,requestId:'documents-fixture'}}});
  const schedule=(doc:DocumentDto,base:number,target:number)=>{
    const items=versions.get(doc.id)!,left=items.find(v=>v.id===base)!,right=items.find(v=>v.id===target)!;
    const id=nextComparison++,report={...structuredClone(partial),id,documentId:doc.id,baseVersionId:base,targetVersionId:target,status:'RUNNING',warnings:[],baseVersion:{id:left.id,versionNumber:left.versionNumber,filename:left.filename},targetVersion:{id:right.id,versionNumber:right.versionNumber,filename:right.filename},job:{id:`job-${id}`,status:'running',stage:'extracting_target',completed:1,total:2}};
    reports.set(id,report);right.comparisonId=id;right.comparisonStatus='PENDING';return report;
  };
  const applyVersion=(doc:DocumentDto,body:Record<string,unknown>)=>{
    const uploaded=body.file as {filename:string;size:number;mimeType:string},items=versions.get(doc.id)??[],previous=items[0];
    const item={...version(nextVersion++,doc.id,(previous?.versionNumber??0)+1),filename:uploaded.filename,fileSize:uploaded.size,mimeType:uploaded.mimeType,changeComment:String(body.changeComment??''),comparisonId:null,comparisonStatus:null};
    items.unshift(item);versions.set(doc.id,items);doc.latestVersion=item;doc.versionCount=items.length;doc.updatedAt=`2026-09-30T10:${String(nextVersion%60).padStart(2,'0')}:00.000Z`;
    if(previous&&body.compareWithPrevious!=='false')schedule(doc,previous.id,item.id);
    return {document:doc,version:item,comparisonId:item.comparisonId,operationId:body.requestKey};
  };
  return (projectId:number,part:string,url:URL,method:string,body:Record<string,unknown>|undefined):{status:number;result:unknown;contentType?:string}|undefined=>{
    if(!part.startsWith('documents'))return undefined;
    const segments=part.split('/'),id=Number(segments[1]),doc=documents.find(d=>d.id===id&&d.projectId===projectId),offset=Number(url.searchParams.get('offset')??0),limit=Number(url.searchParams.get('limit')??25);
    if(part==='documents'){
      if(method==='GET'){
        const q=(url.searchParams.get('q')??'').toLocaleLowerCase('ru-RU'),rows=documents.filter(d=>d.projectId===projectId&&`${d.name} ${d.description}`.toLocaleLowerCase('ru-RU').includes(q));return {result:{items:rows.slice(offset,offset+limit),total:rows.length,limit,offset},status:200};
      }
      if(method==='POST'){
        const created={...documents[0],id:nextDocument++,projectId,name:String(body?.name),description:String(body?.description??''),latestVersion:null,versionCount:0};documents.push(created);return {status:201,result:applyVersion(created,body!)};
      }
    }
    if(!doc)return error(404,'Документ не найден в выбранном проекте');
    if(segments.length===2){
      if(method==='GET')return {status:200,result:doc};
      if(method==='PUT'){
        if(body?.expectedUpdatedAt!==doc.updatedAt)return error(409,'Документ изменился','DOCUMENT_VERSION_CONFLICT');Object.assign(doc,{name:body.name,description:body.description??null,updatedAt:'2026-09-30T10:59:00.000Z'});return {status:200,result:doc};
      }
      if(method==='DELETE'){documents.splice(documents.indexOf(doc),1);versions.delete(doc.id);return {status:200,result:{documentId:doc.id,cleanupPending:false}};}
    }
    if(segments[2]==='versions'){
      if(segments.length===3){
        if(method==='GET'){const rows=versions.get(doc.id)??[];return {status:200,result:{items:rows.slice(offset,offset+limit),total:rows.length,limit,offset}};}
        if(method==='POST'){if(body?.expectedUpdatedAt!==doc.updatedAt)return error(409,'Документ изменился','DOCUMENT_VERSION_CONFLICT');return {status:201,result:applyVersion(doc,body!)};}
      }
      if(segments[4]==='download')return {status:200,result:'PDF 0001 24 В',contentType:'application/pdf'};
    }
    if(segments[2]==='comparisons'){
      if(method==='POST')return {status:202,result:schedule(doc,Number(body?.baseVersionId),Number(body?.targetVersionId))};
      const comparison=reports.get(Number(segments[3]));if(!comparison||comparison.documentId!==doc.id)return error(404,'Сравнение не найдено');
      if(segments[4]==='download')return {status:200,result:comparison.reportText,contentType:'text/plain'};
      if(comparison.status==='RUNNING'){
        const count=(polls.get(comparison.id)??0)+1;polls.set(comparison.id,count);
        if(count>1){comparison.status='DONE';comparison.job={...comparison.job!,status:'completed',stage:'completed',completed:2};for(const v of versions.get(doc.id)??[])if(v.comparisonId===comparison.id)v.comparisonStatus='DONE';comparison.reportJson={pageCount:1,comparedPages:1,partialPages:0,unavailablePages:0,changedPages:1,diffs:[(partial.reportJson as {diffs:unknown[]}).diffs[0]]};}
      }
      return {status:200,result:comparison};
    }
    return error(404,'Неизвестный маршрут документов');
  };
}
