import { QueryTypes, Sequelize, Transaction } from 'sequelize';
import { randomUUID } from 'crypto';
import { ApiError } from '../errors/ApiError';
import { ComparisonDto, PdfExtract, ScheduledComparisonDto } from '../contracts/documents';
import { backgroundQueue, Job, JobHandler } from './BackgroundQueue';
import { storedFile } from '../storage/files';
import { defaultStorageRoot } from '../storage/config';
import { extractPdfText } from './PdfTextExtractor';
import { comparePdfExtracts } from './pdfComparison';
import { deviceImports } from './DeviceImports';

type ComparisonRow = { id:number; document_id:number; base_version_id:number; target_version_id:number; status:string; report_text:string|null; report_json:string|null; warnings:string|null; created_at:string; started_at:string|null; finished_at:string|null };
type Version = {id:number;version_number:number;filename:string;storage_path:string};
const parseJson = (text:string|null) => { try { return text===null?null:JSON.parse(text); } catch { return text; } };
export const comparisonDto = (row:ComparisonRow) => ({id:row.id,documentId:row.document_id,baseVersionId:row.base_version_id,targetVersionId:row.target_version_id,status:row.status,reportText:row.report_text,reportJson:parseJson(row.report_json),warnings:parseJson(row.warnings),createdAt:row.created_at,startedAt:row.started_at,finishedAt:row.finished_at});
export class DocumentComparisons {
  readonly queue;
  constructor(private readonly database:Sequelize,private readonly storageRoot=defaultStorageRoot,private readonly extractor=extractPdfText) { this.queue=backgroundQueue(database); this.queue.register('document_comparison',this.handler()); }
  private select<T extends object>(sql:string,replacements:Record<string,unknown>={},transaction?:Transaction) { return this.database.query<T>(sql,{replacements,transaction,type:QueryTypes.SELECT}); }
  private async document(projectId:number,documentId:number,transaction?:Transaction) {
    const [document]=await this.select<{id:number;status:string}>('SELECT d.id,p.status FROM documents d JOIN projects p ON p.id=d.project_id WHERE d.id=:documentId AND d.project_id=:projectId',{projectId,documentId},transaction);
    if (!document) throw new ApiError(404,'DOCUMENT_NOT_FOUND','Документ не найден в выбранном проекте'); return document;
  }
  private async comparison(projectId:number,documentId:number,id:number,transaction?:Transaction) {
    await this.document(projectId,documentId,transaction);
    const [row]=await this.select<ComparisonRow>('SELECT * FROM document_comparisons WHERE document_id=:documentId AND id=:id',{id,documentId},transaction);
    if (!row) throw new ApiError(404,'COMPARISON_NOT_FOUND','Сравнение не найдено в документе'); return row;
  }
  async versionPair(projectId: number, documentId: number, id: number) {
    const row = await this.comparison(projectId, documentId, id);
    return { baseVersionId: row.base_version_id, targetVersionId: row.target_version_id };
  }
  async get(projectId:number,documentId:number,id:number):Promise<ComparisonDto> { return this.database.transaction(async transaction=>{ await this.queue.ready(transaction); const result=comparisonDto(await this.comparison(projectId,documentId,id,transaction)); const [job]=await this.select<Job>("SELECT * FROM background_jobs WHERE kind='document_comparison' AND subject_id=:id ORDER BY created_at DESC LIMIT 1",{id},transaction); const versions=await this.select<Version>('SELECT * FROM document_versions WHERE document_id=:documentId AND id IN (:ids)',{documentId,ids:[result.baseVersionId,result.targetVersionId]},transaction); const version=(id:number)=>{const row=versions.find(value=>value.id===id);return row?{id:row.id,versionNumber:row.version_number,filename:row.filename}:null;}; return {...result,baseVersion:version(result.baseVersionId),targetVersion:version(result.targetVersionId),job:job?{id:job.id,status:job.state,stage:job.stage,completed:job.completed,total:job.total}:null}; }); }
  async enqueue(projectId:number,documentId:number,baseVersionId:number,targetVersionId:number,requestKey?:string,externalTransaction?:Transaction,actorId?:number):Promise<ScheduledComparisonDto> {
    const write=async(transaction:Transaction)=>{
      await this.queue.ready(transaction); const document=await this.document(projectId,documentId,transaction);
      if (document.status==='archived') throw new ApiError(409,'PROJECT_ARCHIVED','Архивный проект доступен только для чтения');
      if (baseVersionId===targetVersionId) throw new ApiError(400,'COMPARISON_SAME_VERSION','Выберите разные версии');
      const versions=await this.select<Version>('SELECT * FROM document_versions WHERE document_id=:documentId AND id IN (:ids)',{documentId,ids:[baseVersionId,targetVersionId]},transaction);
      if (versions.length!==2) throw new ApiError(404,'VERSION_NOT_FOUND','Версии не найдены в выбранном документе');
      const key=requestKey?`comparison-request:${requestKey}`:`comparison:${documentId}:${baseVersionId}:${targetVersionId}`;
      const [existing]=await this.select<Job>('SELECT * FROM background_jobs WHERE project_id=:projectId AND kind=\'document_comparison\' AND idempotency_key=:key',{projectId,key},transaction);
      if (existing) {
        if (existing.payload!==JSON.stringify({documentId,baseVersionId,targetVersionId})) throw new ApiError(409,'JOB_KEY_CONFLICT','Ключ сравнения уже используется с другими версиями');
        return {...comparisonDto(await this.comparison(projectId,documentId,existing.subject_id!,transaction)),jobId:existing.id};
      }
      const stamp=new Date().toISOString();
      await this.database.query("INSERT INTO document_comparisons(document_id,base_version_id,target_version_id,status,created_at) VALUES(:documentId,:baseVersionId,:targetVersionId,'PENDING',:stamp)",{replacements:{documentId,baseVersionId,targetVersionId,stamp},transaction});
      const [created]=await this.select<{id:number}>('SELECT last_insert_rowid() AS id',{},transaction);
      const job=await this.queue.enqueue(projectId,'document_comparison',key,{documentId,baseVersionId,targetVersionId},created.id,transaction,{actorId});
      return {...comparisonDto(await this.comparison(projectId,documentId,created.id,transaction)),jobId:job.id};
    };
    if (externalTransaction) return write(externalTransaction);
    const result=await this.database.transaction({type:Transaction.TYPES.IMMEDIATE},write);
    this.queue.wake(); return result;
  }
  async adoptInterrupted() {
    await this.database.transaction({type:Transaction.TYPES.IMMEDIATE},async(transaction)=>{
      await this.queue.ready(transaction);
      const rows=await this.select<ComparisonRow & {project_id:number}>("SELECT c.*,d.project_id FROM document_comparisons c JOIN documents d ON d.id=c.document_id WHERE c.status IN ('PENDING','RUNNING') AND NOT EXISTS(SELECT 1 FROM background_jobs j WHERE j.kind='document_comparison' AND j.subject_id=c.id)",{},transaction);
      for (const row of rows) {
        const stamp=new Date().toISOString();
        await this.database.query("INSERT INTO background_jobs(id,project_id,kind,subject_id,idempotency_key,payload,state,stage,created_at,updated_at) VALUES(:id,:projectId,'document_comparison',:subject,:key,:payload,'queued','recovered',:stamp,:stamp)",{replacements:{id:randomUUID(),projectId:row.project_id,subject:row.id,key:`legacy-comparison:${row.id}`,payload:JSON.stringify({documentId:row.document_id,baseVersionId:row.base_version_id,targetVersionId:row.target_version_id}),stamp},transaction});
      }
    });
  }
  private handler():JobHandler {
    const update=(sql:string,replacements:Record<string,unknown>,transaction:Transaction)=>this.database.query(sql,{replacements,transaction}).then(()=>undefined);
    return {
      cancelled:(job,transaction)=>update("UPDATE document_comparisons SET status='CANCELLED',report_text=NULL,report_json=NULL,warnings=:warnings,finished_at=:stamp WHERE id=:id",{id:job.subject_id,warnings:JSON.stringify(['Задание отменено до публикации результата']),stamp:new Date().toISOString()},transaction),
      retry:async(job,_requestKey,actorId,transaction)=>{const payload=JSON.parse(job.payload)as {documentId:number;baseVersionId:number;targetVersionId:number};const result=await this.enqueue(job.project_id,payload.documentId,payload.baseVersionId,payload.targetVersionId,randomUUID(),transaction,actorId);return this.queue.get(job.project_id,result.jobId,transaction);},
      recovered:transaction=>update("UPDATE document_comparisons SET status='PENDING',started_at=NULL,finished_at=NULL WHERE status='RUNNING' AND EXISTS(SELECT 1 FROM background_jobs j WHERE j.kind='document_comparison' AND j.subject_id=document_comparisons.id AND j.state='queued')",{},transaction),
      started:(job,transaction)=>update("UPDATE document_comparisons SET status='RUNNING',started_at=:stamp,finished_at=NULL WHERE id=:id",{id:job.subject_id,stamp:new Date().toISOString()},transaction),
      failed:(job,message,transaction)=>update("UPDATE document_comparisons SET status='FAILED',warnings=:warnings,finished_at=:stamp WHERE id=:id",{id:job.subject_id,warnings:JSON.stringify([message]),stamp:new Date().toISOString()},transaction),
      run:async(job,progress)=>{
        const payload=JSON.parse(job.payload) as {documentId:number;baseVersionId:number;targetVersionId:number};
        const comparison=await this.comparison(job.project_id,payload.documentId,job.subject_id!);
        const versions=await this.select<Version>('SELECT * FROM document_versions WHERE document_id=:documentId AND id IN (:ids)',{documentId:payload.documentId,ids:[comparison.base_version_id,comparison.target_version_id]});
        const base=versions.find(v=>v.id===comparison.base_version_id),target=versions.find(v=>v.id===comparison.target_version_id);
        if (!base || !target) throw new Error('Версии документа отсутствуют');
        const extract=async(version:Version):Promise<PdfExtract>=>{
          try { if (!version.filename.toLowerCase().endsWith('.pdf')) throw new Error('Текстовое сравнение доступно только для PDF'); return await this.extractor(await storedFile(this.storageRoot,version.storage_path)); }
          catch(error) { return {available:false,pageCount:0,pages:[],warnings:[],error:error instanceof Error?error.message:String(error)}; }
        };
        await progress('extracting_base',0,2); const left=await extract(base);
        await progress('extracting_target',1,2); const right=await extract(target);
        await progress('comparing',2,2); const result=comparePdfExtracts(left,right,base.version_number,target.version_number);
        return {result:{comparisonId:comparison.id,status:result.status,pageCount:result.reportJson.pageCount,comparedPages:result.reportJson.comparedPages,changedPages:result.reportJson.changedPages},commit:async transaction=>{const current=await this.document(job.project_id,payload.documentId,transaction);if(current.status==='archived')throw new ApiError(409,'PROJECT_ARCHIVED','Архивный проект доступен только для чтения');await update('UPDATE document_comparisons SET status=:status,report_text=:text,report_json=:json,warnings=:warnings,finished_at=:stamp WHERE id=:id',{id:comparison.id,status:result.status,text:result.reportText,json:JSON.stringify(result.reportJson),warnings:JSON.stringify(result.warnings),stamp:new Date().toISOString()},transaction);}};
      },
    };
  }
}
const services=new WeakMap<Sequelize,DocumentComparisons>();
export function documentComparisons(database:Sequelize,storageRoot=defaultStorageRoot,extractor=extractPdfText) { let service=services.get(database); if (!service) { service=new DocumentComparisons(database,storageRoot,extractor); services.set(database,service); } return service; }
export async function startBackgroundJobs(database:Sequelize,storageRoot=defaultStorageRoot) {
  const tables=await database.query("SELECT name FROM sqlite_master WHERE type='table' AND name='background_jobs'",{type:QueryTypes.SELECT});
  if (!tables.length) return;
  const service=documentComparisons(database,storageRoot); deviceImports(database); await service.adoptInterrupted(); await service.queue.start();
}
