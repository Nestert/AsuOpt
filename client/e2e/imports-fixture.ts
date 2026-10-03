import { importPreviewSchema, type ImportPreviewInput, type ImportRowResult, type ImportSessionDto } from '../../server/src/contracts/imports';
export const existingImport='11111111-1111-4111-8111-111111111111';
const stamp='2026-09-30T10:00:00.000Z';
type FixtureImport={session:ImportSessionDto;config:ImportPreviewInput|null;rows:ImportRowResult[];polls:number};
export function importsFixture(){
  let sequence=1;
  const sessions=new Map<string,FixtureImport>();
  const make=(projectId:number,id:string,filename:string,count=3):FixtureImport=>({session:{id,projectId,filename,format:filename.endsWith('.xlsx')?'xlsx':'csv',sha256:'a'.repeat(64),createdAt:stamp,jobId:null},config:null,rows:Array.from({length:count},(_,i):ImportRowResult=>({rowNumber:i+2,designation:String(i+1).padStart(5,'0'),status:i===count-1?'error':i===0?'update':'create',deviceId:i===0?101:null,changes:[{field:'device.description',before:i===0?'Старое описание':null,after:'Кириллица, 24 В, 4–20 мА'}],errors:i===count-1?[{field:'device.deviceType',message:'Укажите тип устройства'}]:[],reason:null})),polls:0});
  const initial=make(1,existingImport,'0001-ДЛИННОЕ-НАЗВАНИЕ-ИМПОРТА-УСТРОЙСТВ-ВЕДУЩИЕ-НУЛИ.csv',27);initial.config=importPreviewSchema.parse({parse:{},category:'kip',mapping:{'device.posDesignation':0,'device.deviceType':1,'device.description':2,'kip.measureUnit':3}});sessions.set(existingImport,initial);
  return(projectId:number,part:string,url:URL,method:string,body?:Record<string,unknown>):{status:number;result:unknown;contentType?:string}|undefined=>{
    if(!part.startsWith('imports'))return;
    const error=(status:number,message:string)=>({status,result:{error:{message}}});
    if(part==='imports'&&method==='POST'){
      const file=body?.file as {filename?:string}|undefined;
      if(!file?.filename)return error(400,'Выберите файл');
      const id=`00000000-0000-4000-8000-${String(sequence++).padStart(12,'0')}`,item=make(projectId,id,file.filename);sessions.set(id,item);
      return{status:201,result:{session:item.session,sheets:item.session.format==='xlsx'?['Сведения','КИП']:[],table:{sheet:item.session.format==='xlsx'?'Сведения':null,headers:['Позиция','Тип','Описание','Единица'],warnings:[],rows:item.rows.slice(0,10).map(row=>({rowNumber:row.rowNumber,values:[row.designation,'Датчик','24 В','бар'],errors:[]}))},totalRows:item.rows.length}};
    }
    const [,id,...parts]=part.split('/'),item=sessions.get(id);if(!item||item.session.projectId!==projectId)return error(404,'Импорт не найден в выбранном проекте');const operation=parts.join('/');
    const counts={total:item.rows.length,create:item.rows.filter(row=>row.status==='create').length,update:item.rows.filter(row=>row.status==='update').length,skip:0,error:1},offset=Number(url.searchParams.get('offset')??0),limit=Number(url.searchParams.get('limit')??25);
    const preview={previewToken:'a'.repeat(64),counts,items:item.rows.slice(offset,offset+limit),total:item.rows.length,limit,offset,warnings:[]};
    if(!operation)return{status:200,result:{session:item.session,config:item.config,previewToken:item.config?'a'.repeat(64):null}};
    if(operation==='analyze')return{status:200,result:{session:item.session,sheets:item.session.format==='xlsx'?['Сведения','КИП']:[],table:{sheet:body?.sheet??null,headers:['Позиция','Тип','Описание','Единица'],warnings:[],rows:item.rows.slice(0,10).map(row=>({rowNumber:row.rowNumber,values:[row.designation,'Датчик','24 В','бар'],errors:[]}))},totalRows:item.rows.length}};
    if(operation==='preview'){if(method==='POST')item.config=importPreviewSchema.parse(body);return{status:200,result:preview};}
    if(operation==='apply'){
      if(!body?.excludeErrorRows)return error(409,'Есть строки с ошибками');
      item.session.jobId='22222222-2222-4222-8222-222222222222';return{status:202,result:{sessionId:id,jobId:item.session.jobId}};
    }
    if(operation==='report'||operation.endsWith('/report/download')){
      if(!item.session.jobId)return error(409,'Импорт ещё не отправлен');
      const completed=operation!=='report'||++item.polls>1;
      const rows=item.rows.map(row=>({...row,applied:row.status!=='error'})),report={session:item.session,job:{id:item.session.jobId,status:completed?'completed':'running',stage:completed?'completed':'applying',completed:completed?item.rows.length:0,total:item.rows.length,attempts:1,error:null},preview,result:completed?{sessionId:id,filename:item.session.filename,previewToken:preview.previewToken,counts,appliedCounts:{created:counts.create,updated:counts.update},excludedErrorRows:true,rows:operation==='report'?rows.slice(offset,offset+limit):rows,totalRows:rows.length,limit,offset,finishedAt:stamp}:null};
      return operation==='report'?{status:200,result:report}:{status:200,result:JSON.stringify(report),contentType:'application/json'};
    }
    return error(404,'Операция импорта не найдена');
  };
}
