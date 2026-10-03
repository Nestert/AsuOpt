import { randomUUID } from 'crypto';
import { QueryTypes, Sequelize, Transaction } from 'sequelize';
import { ApiError } from '../errors/ApiError';

export type JobKind = 'document_comparison' | 'device_import';
export interface Job {
  id: string; project_id: number; kind: JobKind; subject_id: number | null; idempotency_key: string; payload: string;
  state: 'queued' | 'running' | 'completed' | 'failed'; stage: string; completed: number; total: number; attempts: number;
  result: string | null; error: string | null; created_at: string; updated_at: string;
}
export interface JobHandler {
  run: (_job: Job, _progress: (_stage: string, _completed: number, _total: number) => Promise<void>) => Promise<{ result: unknown; commit?: (_transaction: Transaction) => Promise<void> }>;
  started?: (_job: Job, _transaction: Transaction) => Promise<void>;
  failed?: (_job: Job, _message: string, _transaction: Transaction) => Promise<void>;
  recovered?: (_transaction: Transaction) => Promise<void>;
}
/** One processor for the application's SQLite connection. Handlers publish
 * their result in the same transaction as acknowledgement of the job. */
export class BackgroundQueue {
  private handlers = new Map<JobKind, JobHandler>();
  private failure:string|null=null;
  get status(){return{running:!this.stopped,handlers:[...this.handlers.keys()],failure:this.failure};}
  private stopped = true; private timer?: ReturnType<typeof setTimeout>; private active?: Promise<void>; private processing = false;
  constructor(private readonly database: Sequelize) {}
  register(kind: JobKind, handler: JobHandler) { if (!this.stopped) throw new Error('Register handlers before starting queue'); this.handlers.set(kind, handler); }
  private select<T extends object>(sql: string, replacements: Record<string,unknown> = {}, transaction?: Transaction) { return this.database.query<T>(sql,{type:QueryTypes.SELECT,replacements,transaction}); }
  async ready(transaction?: Transaction) {
    const tables = await this.select("SELECT name FROM sqlite_master WHERE name='schema_migrations' AND type='table'",{},transaction);
    if (!tables.length || !(await this.select('SELECT version FROM schema_migrations WHERE version=9',{},transaction)).length) throw new ApiError(503,'MIGRATION_REQUIRED','Для фоновых заданий требуется миграция 009');
  }
  async enqueue(projectId: number, kind: JobKind, key: string, payload: unknown, subjectId: number | null = null, transaction?: Transaction): Promise<Job> {
    if (!transaction) return this.database.transaction({type:Transaction.TYPES.IMMEDIATE}, async (tx) => this.enqueue(projectId,kind,key,payload,subjectId,tx));
    await this.ready(transaction);
    const [project] = await this.select<{status:string}>('SELECT status FROM projects WHERE id=:projectId',{projectId},transaction);
    if (!project) throw new ApiError(404,'PROJECT_NOT_FOUND','Проект не найден');
    if (project.status==='archived') throw new ApiError(409,'PROJECT_ARCHIVED','Архивный проект доступен только для чтения');
    const [existing] = await this.select<Job>('SELECT * FROM background_jobs WHERE project_id=:projectId AND kind=:kind AND idempotency_key=:key',{projectId,kind,key},transaction);
    const encoded=JSON.stringify(payload);
    if (existing) { if (existing.payload!==encoded || existing.subject_id!==subjectId) throw new ApiError(409,'JOB_KEY_CONFLICT','Ключ задания уже используется с другими данными'); return existing; }
    const id=randomUUID(),stamp=new Date().toISOString();
    await this.database.query("INSERT INTO background_jobs(id,project_id,kind,subject_id,idempotency_key,payload,state,stage,created_at,updated_at) VALUES(:id,:projectId,:kind,:subjectId,:key,:payload,'queued','queued',:stamp,:stamp)",{replacements:{id,projectId,kind,subjectId,key,payload:encoded,stamp},transaction});
    return (await this.select<Job>('SELECT * FROM background_jobs WHERE id=:id',{id},transaction))[0];
  }
  async get(projectId: number, id: string) { await this.ready(); const [job]=await this.select<Job>('SELECT * FROM background_jobs WHERE id=:id AND project_id=:projectId',{id,projectId}); if (!job) throw new ApiError(404,'JOB_NOT_FOUND','Задание не найдено в проекте'); return job; }
  async recover() {
    await this.database.transaction({type:Transaction.TYPES.IMMEDIATE},async (transaction)=>{
      await this.ready(transaction);
      await this.database.query("UPDATE background_jobs SET state='queued',stage='recovered',completed=0,total=0,error=NULL,updated_at=:stamp WHERE state='running'",{replacements:{stamp:new Date().toISOString()},transaction});
      for (const handler of this.handlers.values()) await handler.recovered?.(transaction);
    });
  }
  async start() { if (!this.stopped) return; this.stopped=false; try { await this.recover(); this.wake(); } catch (error) { this.stopped=true; throw error; } }
  async stop() { this.stopped=true; clearTimeout(this.timer); await this.active; }
  wake() {
    if (this.stopped || this.active) return; clearTimeout(this.timer);
    this.active=this.drain().then(()=>{this.failure=null;}).catch(error=>{ this.failure='PROCESSOR_ERROR';console.error('[background] Processor error:',error); }).finally(()=>{
      this.active=undefined; if (!this.stopped) { this.timer=setTimeout(()=>this.wake(),500); this.timer.unref(); }
    });
  }
  /** Also usable without timers in deterministic tests. Never run concurrently. */
  async processNext(): Promise<boolean> {
    if (this.processing) throw new Error('Background processor is already running');
    this.processing=true;
    try { return await this.processOne(); } finally { this.processing=false; }
  }
  private async processOne(): Promise<boolean> {
    if (!this.handlers.size) return false;
    const job = await this.database.transaction({type:Transaction.TYPES.IMMEDIATE},async(transaction)=>{
      await this.ready(transaction);
      const [row]=await this.select<Job>("SELECT * FROM background_jobs WHERE state='queued' AND kind IN (:kinds) ORDER BY created_at,id LIMIT 1",{kinds:[...this.handlers.keys()]},transaction);
      if (!row) return undefined;
      await this.database.query("UPDATE background_jobs SET state='running',stage='starting',attempts=attempts+1,updated_at=:stamp WHERE id=:id",{replacements:{id:row.id,stamp:new Date().toISOString()},transaction});
      await this.handlers.get(row.kind)!.started?.(row,transaction); return {...row,state:'running' as const,attempts:row.attempts+1};
    });
    if (!job) return false;
    const handler=this.handlers.get(job.kind)!;
    try {
      const output=await handler.run(job,async(stage,completed,total)=>{
        if (!Number.isSafeInteger(completed)||!Number.isSafeInteger(total)||completed<0||total<completed) throw new Error('Invalid job progress');
        await this.database.query("UPDATE background_jobs SET stage=:stage,completed=:completed,total=:total,updated_at=:stamp WHERE id=:id AND state='running'",{replacements:{id:job.id,stage,completed,total,stamp:new Date().toISOString()}});
      });
      await this.database.transaction({type:Transaction.TYPES.IMMEDIATE},async(transaction)=>{
        const [current]=await this.select<Job>('SELECT * FROM background_jobs WHERE id=:id',{id:job.id},transaction);
        if (current?.state!=='running') return;
        await output.commit?.(transaction);
        await this.database.query("UPDATE background_jobs SET state='completed',stage='completed',completed=total,result=:result,error=NULL,updated_at=:stamp WHERE id=:id",{replacements:{id:job.id,result:JSON.stringify(output.result)??'null',stamp:new Date().toISOString()},transaction});
      });
    } catch(error) {
      const message=error instanceof Error?error.message:'Не удалось выполнить задание';
      await this.database.transaction({type:Transaction.TYPES.IMMEDIATE},async(transaction)=>{
        const [current]=await this.select<Job>('SELECT * FROM background_jobs WHERE id=:id',{id:job.id},transaction);
        if (current?.state!=='running') return;
        await handler.failed?.(job,message,transaction);
        await this.database.query("UPDATE background_jobs SET state='failed',stage='failed',error=:message,updated_at=:stamp WHERE id=:id",{replacements:{id:job.id,message,stamp:new Date().toISOString()},transaction});
      });
    }
    return true;
  }
  private async drain() { while (!this.stopped && await this.processNext()) { /* serial handler */ } }
}
const queues=new WeakMap<Sequelize,BackgroundQueue>();
export function backgroundQueue(database: Sequelize): BackgroundQueue { let queue=queues.get(database); if (!queue) { queue=new BackgroundQueue(database); queues.set(database,queue); } return queue; }
