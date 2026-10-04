import { randomUUID } from 'crypto';
import { QueryTypes, Sequelize, Transaction } from 'sequelize';
import { ApiError } from '../errors/ApiError';
import type { JobState, ProjectJobKind } from '../contracts/jobs';
export type JobKind=ProjectJobKind;
export interface Job {
  id:string;project_id:number;kind:JobKind;subject_id:number|null;idempotency_key:string;payload:string;
  state:JobState;stage:string;completed:number;total:number;attempts:number;
  result:string|null;error:string|null;created_at:string;updated_at:string;created_by:number|null;parent_job_id:string|null;
}
export interface JobHandler {
  run:(_job:Job,_progress:(_stage:string,_completed:number,_total:number)=>Promise<void>)=>Promise<{result:unknown;commit?:(_transaction:Transaction)=>Promise<void>}>;
  started?:(_job:Job,_transaction:Transaction)=>Promise<void>;
  failed?:(_job:Job,_message:string,_transaction:Transaction)=>Promise<void>;
  cancelled?:(_job:Job,_transaction:Transaction)=>Promise<void>;
  recovered?:(_transaction:Transaction)=>Promise<void>;
  retry?:(_job:Job,_requestKey:string,_actorId:number,_transaction:Transaction)=>Promise<Job>;
}
const nextStamp=(previous?:string)=>{const now=Date.now();return new Date(previous?Math.max(now,Date.parse(previous)+1):now).toISOString();};
/** One processor per SQLite. Writes, final acknowledgement and notification
 * share one transaction; cancellation competes for that same write lock. */
export class BackgroundQueue {
  private handlers=new Map<JobKind,JobHandler>();
  private failure:string|null=null;
  private stopped=true;private timer?:ReturnType<typeof setTimeout>;private active?:Promise<void>;private processing=false;
  get status(){return{running:!this.stopped,handlers:[...this.handlers.keys()],failure:this.failure};}
  constructor(private readonly database:Sequelize){}
  register(kind:JobKind,handler:JobHandler){if(!this.stopped)throw new Error('Register handlers before starting queue');this.handlers.set(kind,handler);}
  private select<T extends object>(sql:string,replacements:Record<string,unknown>={},transaction?:Transaction){return this.database.query<T>(sql,{type:QueryTypes.SELECT,replacements,transaction});}
  private write(sql:string,replacements:Record<string,unknown>,transaction:Transaction){return this.database.query(sql,{replacements,transaction});}
  async ready(transaction?:Transaction){
    const tables=await this.select("SELECT name FROM sqlite_master WHERE name='schema_migrations' AND type='table'",{},transaction);
    if(!tables.length||!(await this.select('SELECT version FROM schema_migrations WHERE version=16',{},transaction)).length)throw new ApiError(503,'MIGRATION_REQUIRED','Для центра заданий требуется офлайн-миграция 016');
  }
  async enqueue(projectId:number,kind:JobKind,key:string,payload:unknown,subjectId:number|null=null,transaction?:Transaction,metadata:{actorId?:number;parentJobId?:string}={}):Promise<Job>{
    if(!transaction)return this.database.transaction({type:Transaction.TYPES.IMMEDIATE},tx=>this.enqueue(projectId,kind,key,payload,subjectId,tx,metadata));
    await this.ready(transaction);
    const [project]=await this.select<{status:string}>('SELECT status FROM projects WHERE id=:projectId',{projectId},transaction);
    if(!project)throw new ApiError(404,'PROJECT_NOT_FOUND','Проект не найден');
    const encoded=JSON.stringify(payload),[existing]=await this.select<Job>('SELECT * FROM background_jobs WHERE project_id=:projectId AND kind=:kind AND idempotency_key=:key',{projectId,kind,key},transaction);
    if(existing){if(existing.payload!==encoded||existing.subject_id!==subjectId)throw new ApiError(409,'JOB_KEY_CONFLICT','Ключ задания уже используется с другими данными');return existing;}
    if(project.status==='archived')throw new ApiError(409,'PROJECT_ARCHIVED','Архивный проект доступен только для чтения');
    if(metadata.parentJobId&&!(await this.select('SELECT id FROM background_jobs WHERE project_id=:projectId AND id=:id',{projectId,id:metadata.parentJobId},transaction)).length)throw new ApiError(404,'JOB_NOT_FOUND','Исходное задание не найдено в проекте');
    const id=randomUUID(),stamp=nextStamp();
    await this.write("INSERT INTO background_jobs(id,project_id,kind,subject_id,idempotency_key,payload,state,stage,created_at,updated_at,created_by,parent_job_id) VALUES(:id,:projectId,:kind,:subjectId,:key,:payload,'queued','queued',:stamp,:stamp,:actor,:parent)",{id,projectId,kind,subjectId,key,payload:encoded,stamp,actor:metadata.actorId??null,parent:metadata.parentJobId??null},transaction);
    return(await this.select<Job>('SELECT * FROM background_jobs WHERE id=:id',{id},transaction))[0];
  }
  async get(projectId:number,id:string,transaction?:Transaction){await this.ready(transaction);const [job]=await this.select<Job>('SELECT * FROM background_jobs WHERE id=:id AND project_id=:projectId',{id,projectId},transaction);if(!job)throw new ApiError(404,'JOB_NOT_FOUND','Задание не найдено в проекте');return job;}
  private authorize(job:Job,user:{id:number;role:string}){if(user.role!=='admin'&&job.created_by!==user.id)throw new ApiError(403,'JOB_CONTROL_FORBIDDEN','Управлять заданием может его автор или администратор');}
  private async notify(job:Job,transaction:Transaction){
    if(job.created_by===null)return;
    await this.write('INSERT OR IGNORE INTO job_notifications(project_id,job_id,user_id,created_at) VALUES(:projectId,:id,:userId,:stamp)',{projectId:job.project_id,id:job.id,userId:job.created_by,stamp:nextStamp()},transaction);
  }
  private async finishCancelled(job:Job,transaction:Transaction){
    const handler=this.handlers.get(job.kind);if(!handler)throw new ApiError(503,'JOB_HANDLER_UNAVAILABLE','Обработчик задания недоступен');
    await handler.cancelled?.(job,transaction);
    await this.write("UPDATE background_jobs SET state='cancelled',stage='cancelled',error=NULL,updated_at=:stamp WHERE id=:id",{id:job.id,stamp:nextStamp(job.updated_at)},transaction);
    await this.notify(job,transaction);
  }
  async cancel(projectId:number,id:string,expectedUpdatedAt:string,user:{id:number;role:string},transaction:Transaction){
    const job=await this.get(projectId,id,transaction);this.authorize(job,user);
    if(job.updated_at!==expectedUpdatedAt)throw new ApiError(409,'JOB_STALE','Состояние задания изменилось. Обновите его');
    if(!['queued','running','cancel_requested'].includes(job.state))throw new ApiError(409,'JOB_TERMINAL','Задание уже завершено; его изменения нельзя отменить');
    if(!this.handlers.has(job.kind))throw new ApiError(503,'JOB_HANDLER_UNAVAILABLE','Обработчик задания недоступен');
    if(job.state==='queued')await this.finishCancelled(job,transaction);
    else if(job.state==='running')await this.write("UPDATE background_jobs SET state='cancel_requested',updated_at=:stamp WHERE id=:id",{id,stamp:nextStamp(job.updated_at)},transaction);
    return this.get(projectId,id,transaction);
  }
  async retry(projectId:number,id:string,expectedUpdatedAt:string,requestKey:string,user:{id:number;role:string},transaction:Transaction){
    const job=await this.get(projectId,id,transaction);this.authorize(job,user);
    if(job.updated_at!==expectedUpdatedAt)throw new ApiError(409,'JOB_STALE','Состояние задания изменилось. Обновите его');
    if(!['failed','cancelled'].includes(job.state))throw new ApiError(409,'JOB_RETRY_NOT_ALLOWED','Повтор возможен только после ошибки или отмены');
    const [child]=await this.select<Job>('SELECT * FROM background_jobs WHERE project_id=:projectId AND parent_job_id=:id',{projectId,id},transaction);
    if(child)return child;
    const handler=this.handlers.get(job.kind);if(!handler?.retry)throw new ApiError(503,'JOB_HANDLER_UNAVAILABLE','Повтор этого задания недоступен');
    const result=await handler.retry(job,requestKey,user.id,transaction);
    await this.write('UPDATE background_jobs SET parent_job_id=:parent WHERE id=:id AND project_id=:projectId',{parent:id,id:result.id,projectId},transaction);
    return this.get(projectId,result.id,transaction);
  }
  async recover(){
    await this.database.transaction({type:Transaction.TYPES.IMMEDIATE},async transaction=>{
      await this.ready(transaction);
      for(const job of await this.select<Job>("SELECT * FROM background_jobs WHERE state='cancel_requested' ORDER BY created_at,id",{},transaction))await this.finishCancelled(job,transaction);
      await this.write("UPDATE background_jobs SET state='queued',stage='recovered',completed=0,total=0,error=NULL,updated_at=:stamp WHERE state='running'",{stamp:nextStamp()},transaction);
      for(const handler of this.handlers.values())await handler.recovered?.(transaction);
    });
  }
  async start(){if(!this.stopped)return;this.stopped=false;try{await this.recover();this.wake();}catch(error){this.stopped=true;throw error;}}
  async stop(){this.stopped=true;clearTimeout(this.timer);await this.active;}
  wake(){
    if(this.stopped||this.active)return;clearTimeout(this.timer);
    this.active=this.drain().then(()=>{this.failure=null;}).catch(error=>{this.failure='PROCESSOR_ERROR';console.error('[background] Processor error:',error);}).finally(()=>{this.active=undefined;if(!this.stopped){this.timer=setTimeout(()=>this.wake(),500);this.timer.unref();}});
  }
  async processNext():Promise<boolean>{if(this.processing)throw new Error('Background processor is already running');this.processing=true;try{return await this.processOne();}finally{this.processing=false;}}
  private async processOne():Promise<boolean>{
    if(!this.handlers.size)return false;
    const job=await this.database.transaction({type:Transaction.TYPES.IMMEDIATE},async transaction=>{
      await this.ready(transaction);
      const [row]=await this.select<Job>("SELECT * FROM background_jobs WHERE state='queued' AND kind IN (:kinds) ORDER BY created_at,id LIMIT 1",{kinds:[...this.handlers.keys()]},transaction);
      if(!row)return undefined;
      await this.write("UPDATE background_jobs SET state='running',stage='starting',attempts=attempts+1,updated_at=:stamp WHERE id=:id",{id:row.id,stamp:nextStamp(row.updated_at)},transaction);
      await this.handlers.get(row.kind)!.started?.(row,transaction);
      return this.get(row.project_id,row.id,transaction);
    });
    if(!job)return false;
    const handler=this.handlers.get(job.kind)!;
    try{
      const output=await handler.run(job,async(stage,completed,total)=>{
        if(!Number.isSafeInteger(completed)||!Number.isSafeInteger(total)||completed<0||total<completed)throw new Error('Invalid job progress');
        await this.database.transaction({type:Transaction.TYPES.IMMEDIATE},async transaction=>{
          const current=await this.get(job.project_id,job.id,transaction);
          if(current.state==='cancel_requested')throw new Error('JOB_CANCELLATION_REQUESTED');
          if(current.state!=='running')throw new Error('JOB_NO_LONGER_RUNNING');
          await this.write('UPDATE background_jobs SET stage=:stage,completed=:completed,total=:total,updated_at=:stamp WHERE id=:id',{id:job.id,stage,completed,total,stamp:nextStamp(current.updated_at)},transaction);
        });
      });
      await this.database.transaction({type:Transaction.TYPES.IMMEDIATE},async transaction=>{
        const [current]=await this.select<Job>('SELECT * FROM background_jobs WHERE id=:id',{id:job.id},transaction);
        if(current?.state==='cancel_requested'){await this.finishCancelled(current,transaction);return;}
        if(current?.state!=='running')return;
        await output.commit?.(transaction);
        await this.write("UPDATE background_jobs SET state='completed',stage='completed',completed=total,result=:result,error=NULL,updated_at=:stamp WHERE id=:id",{id:job.id,result:JSON.stringify(output.result)??'null',stamp:nextStamp(current.updated_at)},transaction);
        await this.notify(current,transaction);
      });
    }catch(error){
      const message=error instanceof Error?error.message:'Не удалось выполнить задание';
      await this.database.transaction({type:Transaction.TYPES.IMMEDIATE},async transaction=>{
        const [current]=await this.select<Job>('SELECT * FROM background_jobs WHERE id=:id',{id:job.id},transaction);
        if(current?.state==='cancel_requested'){await this.finishCancelled(current,transaction);return;}
        if(current?.state!=='running')return;
        await handler.failed?.(current,message,transaction);
        await this.write("UPDATE background_jobs SET state='failed',stage='failed',error=:message,updated_at=:stamp WHERE id=:id",{id:job.id,message,stamp:nextStamp(current.updated_at)},transaction);
        await this.notify(current,transaction);
      });
    }
    return true;
  }
  private async drain(){while(!this.stopped&&await this.processNext()){/* serial handler */}}
}
const queues=new WeakMap<Sequelize,BackgroundQueue>();
export function backgroundQueue(database:Sequelize):BackgroundQueue{let queue=queues.get(database);if(!queue){queue=new BackgroundQueue(database);queues.set(database,queue);}return queue;}
