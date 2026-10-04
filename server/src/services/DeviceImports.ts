import { createHash, randomUUID } from 'crypto';
import path from 'path';
import { QueryTypes, Sequelize, Transaction } from 'sequelize';
import { ApiError } from '../errors/ApiError';
import { createDeviceSchema, updateDeviceSchema } from '../contracts/devices';
import { ImportAnalysis, ImportApplyInput, ImportCounts, ImportParseInput, ImportPreview, ImportPreviewInput, ImportRowResult, ImportSessionDto, ImportSourceRow, ImportTable, ImportSessionInfo, ImportReport, ImportResult } from '../contracts/imports';
import type { ImportMissingPosition, ImportReconciliation } from '../contracts/importHistory';
import { backgroundQueue, Job, JobHandler } from './BackgroundQueue';
import { ImportDeviceAction, ProjectDeviceWriter } from './ProjectDeviceWriter';
import { parseImportFile } from './ImportFileParser';

type Raw=Record<string,unknown>;
type Session={id:string;project_id:number;filename:string;format:'csv'|'xlsx';sha256:string;source:Buffer;created_by:number;created_at:string;preview_token:string|null;preview:string|null;job_id:string|null;retired_at?:string|null};
type Snapshot={device:Raw;kip:Raw|null;zra:Raw|null};
type PlannedRow={result:ImportRowResult;action:ImportDeviceAction|null};
type Plan={config:ImportPreviewInput;table:ImportTable;rows:PlannedRow[];snapshots:Snapshot[];counts:ImportCounts;token:string;missing?:ImportMissingPosition[]};
const hash=(value:string|Buffer)=>createHash('sha256').update(value).digest('hex');
const dto=(row:Session):ImportSessionDto=>({id:row.id,projectId:row.project_id,filename:row.filename,format:row.format,sha256:row.sha256,createdAt:row.created_at,jobId:row.job_id,sourceAvailable:!row.retired_at,retiredAt:row.retired_at??null});

export class DeviceImports {
  readonly queue;
  private readonly writer;
  constructor(private readonly database:Sequelize) {
    this.queue=backgroundQueue(database);this.writer=new ProjectDeviceWriter(database);this.queue.register('device_import',this.handler());
  }
  private select<T extends object>(sql:string,replacements:Raw={},transaction?:Transaction) {return this.database.query<T>(sql,{replacements,transaction,type:QueryTypes.SELECT});}
  private query(sql:string,replacements:Raw,transaction?:Transaction) {return this.database.query(sql,{replacements,transaction});}
  private async project(projectId:number,writable:boolean,transaction?:Transaction) {
    await this.queue.ready(transaction);
    if(!(await this.select('SELECT version FROM schema_migrations WHERE version=11',{},transaction)).length)throw new ApiError(503,'MIGRATION_REQUIRED','Для импорта требуется миграция 011');
    const [project]=await this.select<{status:string}>('SELECT status FROM projects WHERE id=:projectId',{projectId},transaction);
    if(!project)throw new ApiError(404,'PROJECT_NOT_FOUND','Проект не найден');
    if(writable&&project.status==='archived')throw new ApiError(409,'PROJECT_ARCHIVED','Архивный проект доступен только для чтения');
  }
  private async session(projectId:number,id:string,transaction?:Transaction):Promise<Session> {
    await this.project(projectId,false,transaction);
    const [row]=await this.select<Session>('SELECT * FROM import_sessions WHERE id=:id AND project_id=:projectId',{id,projectId},transaction);
    if(!row)throw new ApiError(404,'IMPORT_NOT_FOUND','Импорт не найден в выбранном проекте');return row;
  }
  private sourceAvailable(session:Session) {if(session.retired_at)throw new ApiError(410,'IMPORT_SOURCE_RETIRED','Исходник и предпросмотр удалены по политике хранения. Загрузите новый файл');}
  private async editable(session:Session,transaction:Transaction) {
    if(!session.job_id)return;
    const [job]=await this.select<Job>('SELECT * FROM background_jobs WHERE id=:id',{id:session.job_id},transaction);
    if(job&&!['failed','cancelled'].includes(job.state))throw new ApiError(409,'IMPORT_ALREADY_SUBMITTED','Импорт уже отправлен на применение. Используйте его отчёт');
  }
  async upload(projectId:number,filename:string,source:Buffer,userId:number,options:ImportParseInput):Promise<ImportAnalysis> {
    await this.project(projectId,true);
    if(!source.length||source.length>10*1024*1024)throw new ApiError(400,'IMPORT_FILE_SIZE','Выберите непустой файл не более 10 МБ');
    filename=path.basename(filename.replace(/\\/g,'/'));
    const extension=path.extname(filename).toLowerCase();
    if(!['.csv','.xlsx'].includes(extension))throw new ApiError(400,'IMPORT_FILE_TYPE','Разрешены CSV и XLSX');
    const format=extension==='.csv'?'csv':'xlsx';
    const parsed=await parseImportFile(source,format,options);
    const session:Session={id:randomUUID(),project_id:projectId,filename,format,sha256:hash(source),source,created_by:userId,created_at:new Date().toISOString(),preview:null,preview_token:null,job_id:null};
    await this.database.transaction({type:Transaction.TYPES.IMMEDIATE},async transaction=>{
      await this.project(projectId,true,transaction);
      await this.query('INSERT INTO import_sessions(id,project_id,filename,format,sha256,source,created_by,created_at) VALUES(:id,:project_id,:filename,:format,:sha256,:source,:created_by,:created_at)',session,transaction);
    });
    return{session:dto(session),sheets:parsed.sheets,table:{...parsed.table,rows:parsed.table.rows.slice(0,10)},totalRows:parsed.table.rows.length};
  }
  async analyze(projectId:number,id:string,options:ImportParseInput):Promise<ImportAnalysis> {
    const session=await this.session(projectId,id);this.sourceAvailable(session);const parsed=await parseImportFile(session.source,session.format,options);
    return{session:dto(session),sheets:parsed.sheets,table:{...parsed.table,rows:parsed.table.rows.slice(0,10)},totalRows:parsed.table.rows.length};
  }
  async info(projectId:number,id:string):Promise<ImportSessionInfo> {
    const session=await this.session(projectId,id),plan=session.preview?JSON.parse(session.preview)as Plan:null;
    return{session:dto(session),config:plan?.config??null,previewToken:session.preview_token};
  }
  private async snapshots(projectId:number,designations:string[],transaction:Transaction):Promise<Snapshot[]> {
    const result:Snapshot[]=[];
    const unique=[...new Set(designations)].filter(Boolean).sort();
    for(let offset=0;offset<unique.length;offset+=400) {
      const devices=await this.select<Raw>('SELECT * FROM device_references WHERE project_id=:projectId AND posDesignation IN (:values) ORDER BY id',{projectId,values:unique.slice(offset,offset+400)},transaction);
      if(!devices.length)continue;
      const ids=devices.map(device=>device.id);
      const kips=await this.select<Raw>('SELECT * FROM kips WHERE deviceReferenceId IN (:ids) ORDER BY id',{ids},transaction);
      const zras=await this.select<Raw>('SELECT * FROM zras WHERE deviceReferenceId IN (:ids) ORDER BY id',{ids},transaction);
      for(const device of devices)result.push({device,kip:kips.find(value=>value.deviceReferenceId===device.id)??null,zra:zras.find(value=>value.deviceReferenceId===device.id)??null});
    }
    return result.sort((a,b)=>Number(a.device.id)-Number(b.device.id));
  }
  private row(row:ImportSourceRow,config:ImportPreviewInput,existing:Snapshot|undefined,duplicate:boolean):PlannedRow {
    const designation=(row.values[config.mapping['device.posDesignation']]??'').trim();
    const result:ImportRowResult={rowNumber:row.rowNumber,designation,status:'error',deviceId:existing?Number(existing.device.id):null,changes:[],errors:row.errors.map(message=>({field:'_row',message})),reason:null};
    if(!row.values.some(value=>value.trim())&&!row.errors.length){result.status='skip';result.reason='Пустая строка';return{result,action:null};}
    if(!designation)result.errors.push({field:'device.posDesignation',message:'Укажите позиционное обозначение'});
    if(duplicate)result.errors.push({field:'device.posDesignation',message:'Обозначение повторяется внутри файла'});
    if(existing&&existing.device.dataCategory!==config.category&&existing.device.dataCategory!=='unknown')result.errors.push({field:'device.dataCategory',message:'Категория существующего устройства отличается; измените её отдельно с проверкой параметров'});
    const parts:{device:Raw;kip:Raw;zra:Raw}={device:{},kip:{},zra:{}};
    for(const [field,column]of Object.entries(config.mapping)) {
      const [scope,key]=field.split('.') as ['device'|'kip'|'zra',string];
      const integerField=['controlPoints','fittingsCount'].includes(key);
      let value:string|number|null=integerField&&row.numbers?.[column]!==undefined?row.numbers[column]:(row.values[column]??'').trim();
      const empty=value==='';
      if(empty&&existing&&!config.clearEmpty)continue;
      if(empty&&key!=='posDesignation'&&key!=='deviceType')value=null;
      if(value!==null&&integerField) {
        if(!/^\d+$/.test(String(value))){result.errors.push({field,message:'Требуется целое неотрицательное число'});continue;}
        value=Number(value);
      }
      parts[scope][key]=value;
    }
    parts.device.posDesignation=designation;
    if(!existing&&!parts.device.deviceType&&config.defaultDeviceType)parts.device.deviceType=config.defaultDeviceType;
    if(!existing||existing.device.dataCategory==='unknown'&&config.category!=='unknown')parts.device.dataCategory=config.category;
    const base={device:parts.device,...(config.category==='kip'?{kip:parts.kip}:config.category==='zra'?{zra:parts.zra}:{})};
    const parsed=existing?updateDeviceSchema.safeParse({...base,expectedUpdatedAt:existing.device.updatedAt??null}):createDeviceSchema.safeParse(base);
    if(!parsed.success)for(const issue of parsed.error.issues)result.errors.push({field:issue.path.join('.'),message:issue.message});
    for(const scope of ['device','kip','zra']as const)for(const [key,value]of Object.entries(parts[scope])) {
      const before=existing?.[scope]?.[key]??null;
      if(before!==value)result.changes.push({field:`${scope}.${key}`,before,after:value});
    }
    if(result.errors.length||!parsed.success)return{result,action:null};
    if(existing&&!result.changes.length){result.status='skip';result.reason='Значения совпадают';return{result,action:null};}
    result.status=existing?'update':'create';
    return{result,action:existing?{kind:'update',deviceId:Number(existing.device.id),input:updateDeviceSchema.parse({...base,expectedUpdatedAt:existing.device.updatedAt??null})}:{kind:'create',input:createDeviceSchema.parse(base)}};
  }
  private async plan(projectId:number,session:Session,config:ImportPreviewInput,table:ImportTable,transaction:Transaction):Promise<Plan> {
    for(const [field,column]of Object.entries(config.mapping)) {
      if(column>=table.headers.length)throw new ApiError(400,'IMPORT_MAPPING_INVALID',`Колонка ${column+1} отсутствует`);
      if(field.startsWith('kip.')&&config.category!=='kip'||field.startsWith('zra.')&&config.category!=='zra')throw new ApiError(400,'IMPORT_MAPPING_CATEGORY','Поля параметров не соответствуют категории импорта');
    }
    const designations=table.rows.map(row=>(row.values[config.mapping['device.posDesignation']]??'').trim());
    const snapshots=await this.snapshots(projectId,designations,transaction),byDesignation=new Map(snapshots.map(snapshot=>[String(snapshot.device.posDesignation),snapshot]));
    const frequencies=new Map<string,number>();for(const value of designations)if(value)frequencies.set(value,(frequencies.get(value)??0)+1);
    const rows=table.rows.map((row,index)=>this.row(row,config,byDesignation.get(designations[index]),(frequencies.get(designations[index])??0)>1));
    const counts:ImportCounts={total:rows.length,create:0,update:0,skip:0,error:0};for(const row of rows)counts[row.result.status]++;
    let missing:ImportMissingPosition[]|undefined;
    if(config.reconcile) {
      const present=new Set(designations.filter(Boolean));
      const positions=await this.select<{id:number;posDesignation:string;deviceType:string}>('SELECT id,posDesignation,deviceType FROM device_references WHERE project_id=:projectId AND dataCategory=:category ORDER BY posDesignation,id',{projectId,category:config.category},transaction);
      missing=positions.filter(row=>!present.has(row.posDesignation)).map(row=>({deviceId:row.id,designation:row.posDesignation,deviceType:row.deviceType}));
    }
    const token=hash(JSON.stringify({projectId,source:session.sha256,config,table,snapshots,...(missing?{missing}:{})}));
    return{config,table,rows,snapshots,counts,token,...(missing?{missing}:{})};
  }
  private page(plan:Plan,limit:number,offset:number):ImportPreview {return{previewToken:plan.token,counts:plan.counts,items:plan.rows.slice(offset,offset+limit).map(row=>row.result),total:plan.rows.length,limit,offset,warnings:plan.table.warnings};}
  async preview(projectId:number,id:string,config:ImportPreviewInput,limit=25,offset=0):Promise<ImportPreview> {
    const source=await this.session(projectId,id);this.sourceAvailable(source);const parsed=await parseImportFile(source.source,source.format,config.parse);
    return this.database.transaction({type:Transaction.TYPES.IMMEDIATE},async transaction=>{
      await this.project(projectId,true,transaction);const session=await this.session(projectId,id,transaction);await this.editable(session,transaction);this.sourceAvailable(session);
      const plan=await this.plan(projectId,session,config,parsed.table,transaction);
      await this.query('UPDATE import_sessions SET preview_token=:token,preview=:preview WHERE id=:id',{id,token:plan.token,preview:JSON.stringify(plan)},transaction);
      return this.page(plan,limit,offset);
    });
  }
  async getPreview(projectId:number,id:string,limit=25,offset=0):Promise<ImportPreview> {
    const session=await this.session(projectId,id);if(!session.preview)throw new ApiError(409,'IMPORT_PREVIEW_REQUIRED','Сначала проверьте файл и сопоставление');return this.page(JSON.parse(session.preview)as Plan,limit,offset);
  }
  async reconciliation(projectId:number,id:string,limit=25,offset=0):Promise<ImportReconciliation> {
    const session=await this.session(projectId,id);this.sourceAvailable(session);
    if(!session.preview)throw new ApiError(409,'IMPORT_PREVIEW_REQUIRED','Сначала проверьте файл');
    const plan=JSON.parse(session.preview)as Plan;
    if(!plan.config.reconcile)throw new ApiError(409,'IMPORT_RECONCILIATION_REQUIRED','Включите сверку перечня и проверьте файл');
    const missing=plan.missing??[];
    return{added:plan.counts.create,changed:plan.counts.update,unchanged:plan.counts.skip,errors:plan.counts.error,category:plan.config.category,items:missing.slice(offset,offset+limit),total:missing.length,limit,offset};
  }
  private async schedule(projectId:number,id:string,input:ImportApplyInput,transaction:Transaction,actorId?:number):Promise<{jobId:string;sessionId:string}> {
      await this.project(projectId,false,transaction);const session=await this.session(projectId,id,transaction);
      const key=`import:${input.requestKey}`,payload={sessionId:id,previewToken:input.previewToken,excludeErrorRows:input.excludeErrorRows};
      const [existing]=await this.select<Job>("SELECT * FROM background_jobs WHERE project_id=:projectId AND kind='device_import' AND idempotency_key=:key",{projectId,key},transaction);
      if(existing){if(existing.payload!==JSON.stringify(payload))throw new ApiError(409,'JOB_KEY_CONFLICT','Ключ задания уже используется с другими данными');return{jobId:existing.id,sessionId:id};}
      await this.project(projectId,true,transaction);this.sourceAvailable(session);
      if(!session.preview||session.preview_token!==input.previewToken)throw new ApiError(409,'IMPORT_PREVIEW_STALE','Предпросмотр изменился. Проверьте файл повторно');
      await this.editable(session,transaction);
      const saved=JSON.parse(session.preview)as Plan;
      if(saved.counts.error&&!input.excludeErrorRows)throw new ApiError(409,'IMPORT_ROWS_INVALID','Есть строки с ошибками. Исправьте файл или явно исключите эти строки');
      const current=await this.plan(projectId,session,saved.config,saved.table,transaction);
      if(current.token!==input.previewToken)throw new ApiError(409,'IMPORT_PREVIEW_STALE','Устройства изменились после проверки. Создайте новый предпросмотр');
      const job=await this.queue.enqueue(projectId,'device_import',key,payload,null,transaction,{actorId:actorId??session.created_by});
      await this.query('UPDATE import_sessions SET job_id=:jobId WHERE id=:id',{id,jobId:job.id},transaction);
      return{jobId:job.id,sessionId:id};
  }
  async apply(projectId:number,id:string,input:ImportApplyInput,actorId?:number):Promise<{jobId:string;sessionId:string}> {
    const result=await this.database.transaction({type:Transaction.TYPES.IMMEDIATE},transaction=>this.schedule(projectId,id,input,transaction,actorId));
    this.queue.wake();return result;
  }
  async report(projectId:number,id:string,full=false,jobId?:string,limit=25,offset=0):Promise<ImportReport> {
    const session=await this.session(projectId,id);
    if(!jobId&&!session.job_id)throw new ApiError(409,'IMPORT_NOT_SUBMITTED','Импорт ещё не отправлен');
    const job=await this.queue.get(projectId,jobId??session.job_id!);
    if(job.kind!=='device_import'||JSON.parse(job.payload).sessionId!==id)throw new ApiError(404,'IMPORT_JOB_NOT_FOUND','Задание не относится к выбранному импорту');
    const saved=session.preview?JSON.parse(session.preview)as Plan:null;
    const plan=saved?.token===JSON.parse(job.payload).previewToken?saved:null;
    const result=job.result?JSON.parse(job.result)as ImportResult:null;
    return{session:dto(session),job:{id:job.id,status:job.state,stage:job.stage,completed:job.completed,total:job.total,attempts:job.attempts,error:job.error},result:result?{...result,totalRows:result.rows.length,rows:full?result.rows:result.rows.slice(offset,offset+limit),limit:full?result.rows.length:limit,offset:full?0:offset}:null,preview:plan?this.page(plan,full?plan.rows.length:limit,full?0:offset):null};
  }
  private handler():JobHandler {
    const unsuccessful=async(job:Job,message:string|undefined,transaction:Transaction,cancelled=false)=>{
        const payload=JSON.parse(job.payload)as {sessionId:string;previewToken:string;excludeErrorRows:boolean};
        const session=await this.session(job.project_id,payload.sessionId,transaction);
        const plan=session.preview?JSON.parse(session.preview)as Plan:null;
        const result={sessionId:session.id,filename:session.filename,previewToken:payload.previewToken,counts:plan?.counts??null,appliedCounts:{created:0,updated:0},excludedErrorRows:payload.excludeErrorRows,rows:plan?.rows.map(row=>({...row.result,applied:false}))??[],rolledBack:true,...(message?{error:message}:{}),...(cancelled?{cancelled:true}:{}),finishedAt:new Date().toISOString()};
        await this.query('UPDATE background_jobs SET result=:result WHERE id=:id',{id:job.id,result:JSON.stringify(result)},transaction);
      };
    return{
      failed:unsuccessful,
      cancelled:(job,transaction)=>unsuccessful(job,undefined,transaction,true),
      retry:async(job,_requestKey,actorId,transaction)=>{const payload=JSON.parse(job.payload)as {sessionId:string;previewToken:string;excludeErrorRows:boolean};const scheduled=await this.schedule(job.project_id,payload.sessionId,{...payload,requestKey:randomUUID()},transaction,actorId);return this.queue.get(job.project_id,scheduled.jobId,transaction);},
      run:async(job,progress)=>{
      const payload=JSON.parse(job.payload)as {sessionId:string;previewToken:string;excludeErrorRows:boolean};
      const session=await this.session(job.project_id,payload.sessionId);
      if(!session.preview||session.preview_token!==payload.previewToken)throw new Error('Предпросмотр изменился');
      const plan=JSON.parse(session.preview)as Plan;
      await progress('validating',0,plan.counts.total);
      const result={sessionId:session.id,filename:session.filename,previewToken:plan.token,counts:{...plan.counts},appliedCounts:{created:0,updated:0},excludedErrorRows:payload.excludeErrorRows,rows:plan.rows.map(row=>({...row.result,applied:false})),finishedAt:''};
      await progress('applying',0,plan.counts.total);
      return{result,commit:async transaction=>{
        await this.project(job.project_id,true,transaction);
        const latest=await this.session(job.project_id,session.id,transaction);
        if(latest.preview_token!==payload.previewToken)throw new Error('Предпросмотр изменился');
        const current=await this.plan(job.project_id,latest,plan.config,plan.table,transaction);
        if(current.token!==payload.previewToken)throw new Error('Устройства изменились после проверки. Создайте новый предпросмотр');
        if(plan.counts.error&&!payload.excludeErrorRows)throw new Error('Строки с ошибками не исключены');
        const actions=plan.rows.filter(row=>row.action!==null);
        const ids=await this.writer.applyImport(job.project_id,actions.map(row=>row.action!),transaction,{actorId:job.created_by,source:'import',operationId:job.id});
        const byRow=new Map(result.rows.map(row=>[row.rowNumber,row]));
        actions.forEach((row,index)=>{const target=byRow.get(row.result.rowNumber)!;target.deviceId=ids[index];target.applied=true;result.appliedCounts[row.action!.kind==='create'?'created':'updated']++;});
        result.finishedAt=new Date().toISOString();
      }};
    }};
  }
}
const services=new WeakMap<Sequelize,DeviceImports>();
export function deviceImports(database:Sequelize) {let service=services.get(database);if(!service){service=new DeviceImports(database);services.set(database,service);}return service;}
