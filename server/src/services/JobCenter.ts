import { QueryTypes, Sequelize, Transaction } from 'sequelize';
import { z } from 'zod';
import { ApiError } from '../errors/ApiError';
import { jobControlSchema, type JobControlInput, type JobListInput, type JobNotificationListInput, type JobNotificationPage, type JobPage, type JobResultTarget, type ProjectJobDto } from '../contracts/jobs';
import { backgroundQueue, type Job } from './BackgroundQueue';
import { EngineeringOperations } from './EngineeringOperations';
type Row=Job&{author:string|null;filename:string|null;session_id:string|null;document_name:string|null;document_id:number|null;comparison_id:number|null};
const parse=(input:string|null):Record<string,unknown>|null=>{if(input===null)return null;try{const value=JSON.parse(input);return value&&typeof value==='object'&&!Array.isArray(value)?value:null;}catch{return null;}};
const summary=(input:string|null)=>{const value=parse(input);if(!value)return null;return Object.fromEntries(['appliedCounts','counts','rolledBack','cancelled','finishedAt','status','pageCount','comparedPages','changedPages'].filter(key=>key in value).map(key=>[key,value[key]]));};
const like=(q:string)=>'%'+q.replace(/[\\%_]/g,value=>'\\'+value)+'%';
export class JobCenter {
  private readonly operations;readonly queue;
  constructor(private readonly database:Sequelize){this.operations=new EngineeringOperations(database);this.queue=backgroundQueue(database);}
  private select<T extends object>(sql:string,values:Record<string,unknown>,transaction:Transaction){return this.database.query<T>(sql,{replacements:values,type:QueryTypes.SELECT,transaction});}
  private async ready(transaction:Transaction){await this.queue.ready(transaction);}
  private async joined(transaction:Transaction){
    const names=new Set((await this.select<{name:string}>("SELECT name FROM sqlite_master WHERE type='table'",{},transaction)).map(row=>row.name));
    const user=names.has('users'),documents=names.has('documents')&&names.has('document_comparisons');
    return {columns:`j.*,s.filename,s.id session_id,${user?'u.username':'NULL'} author,${documents?'d.name':'NULL'} document_name,${documents?'d.id':'NULL'} document_id,${documents?'c.id':'NULL'} comparison_id`,from:`background_jobs j LEFT JOIN import_sessions s ON j.kind='device_import' AND s.project_id=j.project_id AND s.id=json_extract(j.payload,'$.sessionId') ${user?'LEFT JOIN users u ON u.id=j.created_by':''} ${documents?"LEFT JOIN document_comparisons c ON j.kind='document_comparison' AND c.id=j.subject_id AND c.document_id=json_extract(j.payload,'$.documentId') LEFT JOIN documents d ON d.id=c.document_id AND d.project_id=j.project_id":''}`};
  }
  private dto(row:Row):ProjectJobDto {
    let target:JobResultTarget|null=null;
    if(row.kind==='device_import'&&row.session_id&&z.string().uuid().safeParse(row.session_id).success)target={kind:'device_import',sessionId:row.session_id,jobId:row.id};
    if(row.kind==='document_comparison'&&row.document_id&&row.comparison_id)target={kind:'document_comparison',documentId:row.document_id,comparisonId:row.comparison_id};
    return{id:row.id,projectId:row.project_id,kind:row.kind,status:row.state,title:row.kind==='device_import'?(row.filename??'Импорт устройств'):(row.document_name??'Сравнение документа'),stage:row.stage,completed:row.completed,total:row.total,attempts:row.attempts,createdBy:row.created_by,author:row.author,createdAt:row.created_at,updatedAt:row.updated_at,parentJobId:row.parent_job_id,error:row.error,target,result:summary(row.result)};
  }
  private async row(projectId:number,id:string,transaction:Transaction){const join=await this.joined(transaction),[row]=await this.select<Row>(`SELECT ${join.columns} FROM ${join.from} WHERE j.project_id=:projectId AND j.id=:id`,{projectId,id},transaction);if(!row)throw new ApiError(404,'JOB_NOT_FOUND','Задание не найдено в проекте');return row;}
  async get(projectId:number,id:string):Promise<ProjectJobDto>{return this.operations.read(projectId,async transaction=>{await this.ready(transaction);return this.dto(await this.row(projectId,id,transaction));});}
  async list(projectId:number,input:JobListInput):Promise<JobPage<ProjectJobDto>>{
    return this.operations.read(projectId,async transaction=>{
      await this.ready(transaction);const join=await this.joined(transaction),where="j.project_id=:projectId AND (COALESCE(s.filename,'') LIKE :q ESCAPE '\\'"+(join.columns.includes('d.name')?" OR COALESCE(d.name,'') LIKE :q ESCAPE '\\'":'')+" OR j.id LIKE :q ESCAPE '\\')"+(input.kind?' AND j.kind=:kind':'')+(input.state==='active'?" AND j.state IN ('queued','running','cancel_requested')":input.state?' AND j.state=:state':'');
      const values={...input,projectId,q:like(input.q)};
      const [count]=await this.select<{total:number}>(`SELECT COUNT(*) total FROM ${join.from} WHERE ${where}`,values,transaction),rows=await this.select<Row>(`SELECT ${join.columns} FROM ${join.from} WHERE ${where} ORDER BY j.created_at DESC,j.id DESC LIMIT :limit OFFSET :offset`,values,transaction);
      return{items:rows.map(row=>this.dto(row)),total:count.total,limit:input.limit,offset:input.offset};
    });
  }
  async control(projectId:number,id:string,action:'cancel'|'retry',input:JobControlInput,user:{id:number;role:string}):Promise<ProjectJobDto>{
    input=jobControlSchema.parse(input);
    const result=await this.operations.repeatSafe(projectId,'job-'+action,{...input,jobId:id,actorId:user.id},{actorId:user.id},async transaction=>{
      await this.ready(transaction);
      const job=action==='cancel'?await this.queue.cancel(projectId,id,input.expectedUpdatedAt,user,transaction):await this.queue.retry(projectId,id,input.expectedUpdatedAt,input.requestKey,user,transaction);
      return this.dto(await this.row(projectId,job.id,transaction));
    });
    this.queue.wake();return result;
  }
  async notifications(projectId:number,userId:number,input:JobNotificationListInput):Promise<JobNotificationPage>{
    return this.operations.read(projectId,async transaction=>{
      await this.ready(transaction);const join=await this.joined(transaction),base='n.project_id=:projectId AND n.user_id=:userId',where=base+(input.unreadOnly==='true'?' AND n.read_at IS NULL':''),values={projectId,userId,...input};
      const [all]=await this.select<{total:number;unread:number}>(`SELECT COUNT(*) total,COALESCE(SUM(read_at IS NULL),0) unread FROM job_notifications n WHERE ${base}`,values,transaction);
      const [filtered]=await this.select<{total:number}>(`SELECT COUNT(*) total FROM job_notifications n WHERE ${where}`,values,transaction);
      const rows=await this.select<Row&{notification_id:number;notification_at:string;read_at:string|null}>(`SELECT ${join.columns},n.id notification_id,n.created_at notification_at,n.read_at FROM ${join.from} JOIN job_notifications n ON j.id=n.job_id AND j.project_id=n.project_id WHERE ${where} ORDER BY n.created_at DESC,n.id DESC LIMIT :limit OFFSET :offset`,values,transaction);
      return{items:rows.map(row=>{const job=this.dto(row);return{id:row.notification_id,projectId,jobId:job.id,title:job.title,status:job.status,createdAt:row.notification_at,readAt:row.read_at,target:job.target};}),total:filtered.total,limit:input.limit,offset:input.offset,unread:all.unread};
    });
  }
  async markRead(projectId:number,id:number,userId:number):Promise<{readAt:string}>{
    return this.operations.write(projectId,async transaction=>{
      await this.ready(transaction);const [row]=await this.select<{read_at:string|null}>('SELECT read_at FROM job_notifications WHERE id=:id AND project_id=:projectId AND user_id=:userId',{id,projectId,userId},transaction);
      if(!row)throw new ApiError(404,'NOTIFICATION_NOT_FOUND','Уведомление не найдено');
      const readAt=row.read_at??new Date().toISOString();
      if(!row.read_at)await this.database.query('UPDATE job_notifications SET read_at=:readAt WHERE id=:id AND project_id=:projectId AND user_id=:userId',{replacements:{id,projectId,userId,readAt},transaction});
      return{readAt};
    });
  }
}
