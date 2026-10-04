import fs from 'fs';
import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';
import { QueryTypes, Sequelize, Transaction } from 'sequelize';
import express from 'express';
import request from 'supertest';
import { engineeringFixture } from './fixtures/engineering';
import { JobCenter } from '../src/services/JobCenter';
import { deviceImports, DeviceImports } from '../src/services/DeviceImports';
import { documentComparisons, DocumentComparisons } from '../src/services/DocumentComparisons';
import { backgroundQueue } from '../src/services/BackgroundQueue';
import { ProjectDeviceWriter } from '../src/services/ProjectDeviceWriter';
import { importParseSchema, importPreviewSchema } from '../src/contracts/imports';
import { jobListSchema, jobNotificationListSchema } from '../src/contracts/jobs';
import { errorHandler } from '../src/middleware/errorHandler';
import { createProjectV2Router } from '../src/routes/projectV2Routes';
const user={id:1,role:'user'},admin={id:2,role:'admin'};
const config=importPreviewSchema.parse({parse:{},category:'kip',mapping:{'device.posDesignation':0,'device.deviceType':1,'kip.measureUnit':2}});
const notificationOptions=jobNotificationListSchema.parse({});
const extract={available:true,pageCount:1,pages:[{page:1,text:'24 мА',isScanned:false}],warnings:[]};
jest.mock('../src/middleware/auth',()=>({authenticateToken:(req:express.Request,res:express.Response,next:express.NextFunction)=>{if(req.headers.authorization==='Bearer user'){req.user={...user,username:'engineer',email:'engineer@test'};next();}else res.status(401).end();}}));
const deferred=<T,>()=>{let resolve!:(value:T)=>void;const promise=new Promise<T>(done=>{resolve=done;});return{promise,resolve};};
describe('atomic job cancellation, attempts and private notifications',()=>{
  let directory:string,root:string,database:Sequelize,imports:DeviceImports,comparisons:DocumentComparisons,center:JobCenter,extractor:jest.Mock;
  const select=(sql:string)=>database.query(sql,{type:QueryTypes.SELECT});
  beforeEach(async()=>{directory=fs.mkdtempSync(path.join(os.tmpdir(),'asuopt-job-center-'));root=path.join(directory,'uploads');database=await engineeringFixture(path.join(directory,'test.sqlite'));
    await database.query('CREATE TABLE users(id INTEGER PRIMARY KEY,username TEXT)');await database.query("INSERT INTO users VALUES(1,'engineer'),(2,'administrator')");
    fs.mkdirSync(path.join(root,'documents/5'),{recursive:true});fs.writeFileSync(path.join(root,'documents/5/v1.pdf'),'%PDF-1.4 synthetic');fs.writeFileSync(path.join(root,'documents/5/v2.pdf'),'%PDF-1.4 synthetic');
    imports=deviceImports(database);extractor=jest.fn().mockResolvedValue(extract);comparisons=documentComparisons(database,root,extractor);center=new JobCenter(database);
  });
  afterEach(async()=>{jest.restoreAllMocks();await imports.queue.stop();await database.close();fs.rmSync(directory,{recursive:true,force:true});});
  const imported=async(actorId=1)=>{const file=await imports.upload(1,'0001 Приборы.csv',Buffer.from('Позиция;Тип;Единица\n0001;Датчик;бар\n0002;Датчик;бар'),1,importParseSchema.parse({})),preview=await imports.preview(1,file.session.id,config);const requestKey=randomUUID(),job=await imports.apply(1,file.session.id,{previewToken:preview.previewToken,requestKey,excludeErrorRows:false},actorId);return{...job,requestKey,previewToken:preview.previewToken};};
  const control=async(id:string,action:'cancel'|'retry',actor=user)=>{const job=await center.get(1,id),body={requestKey:randomUUID(),expectedUpdatedAt:job.updatedAt};return{body,result:await center.control(1,id,action,body,actor)};};
  it('cancels queued imports without writes, preserves the report and repeats a control request safely',async()=>{
    const job=await imported(),cancelled=await control(job.jobId,'cancel');expect(cancelled.result.status).toBe('cancelled');expect(await imports.queue.processNext()).toBe(false);
    const report=await imports.report(1,job.sessionId,true);expect(report.result).toMatchObject({cancelled:true,rolledBack:true,appliedCounts:{created:0,updated:0}});expect(report.result!.rows.every(row=>!row.applied)).toBe(true);
    expect(await select('SELECT * FROM device_audit_events')).toEqual([]);expect(await select("SELECT id FROM device_references WHERE posDesignation='0002'")).toEqual([]);
    expect(await center.control(1,job.jobId,'cancel',{...cancelled.body,requestKey:cancelled.body.requestKey.toUpperCase()},user)).toEqual(cancelled.result);
    expect((await center.notifications(1,1,notificationOptions)).items[0]).toMatchObject({status:'cancelled',target:{kind:'device_import',sessionId:job.sessionId,jobId:job.jobId}});
    expect((await center.notifications(1,2,notificationOptions)).total).toBe(0);
  });
  it('keeps cancellation pending during extraction, then discards the PDF result before commit',async()=>{
    const entered=deferred<void>(),release=deferred<typeof extract>();extractor.mockImplementationOnce(()=>{entered.resolve();return release.promise;});
    const scheduled=await comparisons.enqueue(1,5,7,9,randomUUID(),undefined,1),running=imports.queue.processNext();await entered.promise;
    const requested=await control(scheduled.jobId,'cancel');expect(requested.result.status).toBe('cancel_requested');expect(requested.result.stage).toBe('extracting_base');expect((await comparisons.get(1,5,scheduled.id)).status).toBe('RUNNING');
    release.resolve(extract);await running;expect((await center.get(1,scheduled.jobId)).status).toBe('cancelled');expect(await select('SELECT report_text,report_json,status FROM document_comparisons WHERE id='+scheduled.id)).toEqual([{report_text:null,report_json:null,status:'CANCELLED'}]);expect(extractor).toHaveBeenCalledTimes(1);
    const notes=await center.notifications(1,1,notificationOptions);expect(notes.items[0].target).toEqual({kind:'document_comparison',documentId:5,comparisonId:scheduled.id});
  });
  it('checks cancellation again when a handler has already prepared canonical writes',async()=>{
    const entered=deferred<void>(),release=deferred<void>(),commit=jest.fn(async(transaction:Transaction)=>{await new ProjectDeviceWriter(database).applyImport(1,[{kind:'create',input:{device:{posDesignation:'PREPARED-001',deviceType:'Датчик',dataCategory:'kip'}}}],transaction,{actorId:1,source:'import'});});
    imports.queue.register('device_import',{run:async()=>{entered.resolve();await release.promise;return{result:{ready:true},commit};}});
    const job=await imports.queue.enqueue(1,'device_import',randomUUID(),{},null,undefined,{actorId:1}),running=imports.queue.processNext();await entered.promise;await control(job.id,'cancel');release.resolve();await running;
    expect(commit).not.toHaveBeenCalled();expect((await center.get(1,job.id)).status).toBe('cancelled');expect(await select("SELECT id FROM device_references WHERE posDesignation='PREPARED-001'")).toEqual([]);expect(await select('SELECT * FROM device_audit_events')).toEqual([]);
  });
  it('lets a locked commit finish and rejects a later cancellation without claiming rollback',async()=>{
    const entered=deferred<void>(),release=deferred<void>(),original=ProjectDeviceWriter.prototype.applyImport;
    jest.spyOn(ProjectDeviceWriter.prototype,'applyImport').mockImplementation(async function(this:ProjectDeviceWriter,...args:Parameters<typeof original>){entered.resolve();await release.promise;return original.apply(this,args);});
    const job=await imported(),running=imports.queue.processNext();await entered.promise;
    const current=await imports.queue.get(1,job.jobId),pending=center.control(1,job.jobId,'cancel',{requestKey:randomUUID(),expectedUpdatedAt:current.updated_at},user).then(value=>({value}),error=>({error}));
    release.resolve();await running;const answer=await pending;expect(answer).toHaveProperty('error');expect((await center.get(1,job.jobId)).status).toBe('completed');expect((await imports.report(1,job.sessionId)).result).toMatchObject({appliedCounts:{created:1,updated:1}});expect(await select('SELECT * FROM device_audit_events')).toHaveLength(2);
  });
  it('creates one independent retry attempt, retains the cancelled report and never reapplies completed imports',async()=>{
    const job=await imported();await control(job.jobId,'cancel');const old=await imports.report(1,job.sessionId,true),retried=await control(job.jobId,'retry');expect(retried.result.id).not.toBe(job.jobId);expect(retried.result.parentJobId).toBe(job.jobId);expect(retried.result.status).toBe('queued');
    expect(await center.control(1,job.jobId,'retry',retried.body,user)).toEqual(retried.result);await imports.queue.processNext();expect((await center.get(1,retried.result.id)).status).toBe('completed');
    expect((await imports.report(1,job.sessionId,true,job.jobId)).result).toEqual(old.result);expect((await control(job.jobId,'retry')).result.id).toBe(retried.result.id);
    await expect(control(retried.result.id,'retry')).rejects.toMatchObject({code:'JOB_RETRY_NOT_ALLOWED'});expect(await select('SELECT * FROM background_jobs')).toHaveLength(2);expect(await select('SELECT * FROM device_audit_events')).toHaveLength(2);expect((await center.notifications(1,1,notificationOptions)).total).toBe(2);
  });
  it('uses a fresh internal attempt key even when a retry control key matches the original apply key',async()=>{
    const job=await imported();await control(job.jobId,'cancel');const old=await center.get(1,job.jobId),retry=await center.control(1,job.jobId,'retry',{requestKey:job.requestKey,expectedUpdatedAt:old.updatedAt},user);expect(retry.id).not.toBe(job.jobId);expect(retry.parentJobId).toBe(job.jobId);expect((await center.get(1,job.jobId)).parentJobId).toBeNull();
  });
  it('retries a transient failed import with an unchanged checked snapshot and independent results',async()=>{
    await database.query("CREATE TRIGGER reject_new BEFORE INSERT ON kips WHEN NEW.deviceReferenceId<>101 BEGIN SELECT RAISE(ABORT,'transient failure'); END");const job=await imported();await imports.queue.processNext();const old=await imports.report(1,job.sessionId,true);expect(old.job.status).toBe('failed');expect(await select('SELECT * FROM device_audit_events')).toEqual([]);await database.query('DROP TRIGGER reject_new');
    const retry=await control(job.jobId,'retry');await imports.queue.processNext();expect((await center.get(1,retry.result.id)).status).toBe('completed');expect((await imports.report(1,job.sessionId,true,job.jobId)).result).toEqual(old.result);expect((await center.list(1,jobListSchema.parse({state:'completed',q:'Приборы'}))).total).toBe(1);
  });
  it('rejects stale or retired import sources on retry without creating an attempt',async()=>{
    const job=await imported();await control(job.jobId,'cancel');await database.query("UPDATE device_references SET description='Чужая правка' WHERE id=101");await expect(control(job.jobId,'retry')).rejects.toMatchObject({code:'IMPORT_PREVIEW_STALE'});expect(await select('SELECT * FROM background_jobs')).toHaveLength(1);
    await database.query("UPDATE import_sessions SET source=X'',preview=NULL,preview_token=NULL,retired_at='2026-10-04T12:00:00.000Z'");await expect(control(job.jobId,'retry')).rejects.toMatchObject({code:'IMPORT_SOURCE_RETIRED'});
  });
  it('recovers a persisted cancellation without rerunning the import after reopening SQLite',async()=>{
    const job=await imported();await database.query("UPDATE background_jobs SET state='cancel_requested',stage='applying',attempts=1 WHERE id=:id",{replacements:{id:job.jobId}});await database.close();
    database=new Sequelize({dialect:'sqlite',storage:path.join(directory,'test.sqlite'),logging:false});imports=deviceImports(database);comparisons=documentComparisons(database,root,extractor);center=new JobCenter(database);await imports.queue.recover();expect(await imports.queue.processNext()).toBe(false);expect((await center.get(1,job.jobId)).status).toBe('cancelled');expect(await select('SELECT * FROM device_audit_events')).toEqual([]);expect((await center.notifications(1,1,notificationOptions)).total).toBe(1);
  });
  it('uses the applying user for audit and notifications and enforces control and notification ownership',async()=>{
    const job=await imported(2),current=await center.get(1,job.jobId);expect(current.createdBy).toBe(2);
    await expect(center.control(1,job.jobId,'cancel',{requestKey:randomUUID(),expectedUpdatedAt:current.updatedAt},user)).rejects.toMatchObject({code:'JOB_CONTROL_FORBIDDEN'});await expect(center.get(2,job.jobId)).rejects.toMatchObject({code:'JOB_NOT_FOUND'});
    await imports.queue.processNext();expect(await select('SELECT DISTINCT actor_id FROM device_audit_events')).toEqual([{actor_id:2}]);const notifications=await center.notifications(1,2,notificationOptions);expect(notifications.unread).toBe(1);expect((await center.notifications(1,1,notificationOptions)).total).toBe(0);
    const id=notifications.items[0].id;await expect(center.markRead(1,id,1)).rejects.toMatchObject({code:'NOTIFICATION_NOT_FOUND'});await expect(center.markRead(2,id,2)).rejects.toMatchObject({code:'NOTIFICATION_NOT_FOUND'});const read=await center.markRead(1,id,2);expect(await center.markRead(1,id,2)).toEqual(read);expect((await center.notifications(1,2,jobNotificationListSchema.parse({unreadOnly:'true'}))).total).toBe(0);expect((await center.notifications(1,2,notificationOptions)).total).toBe(1);
  });
  it('rolls back canonical writes if notifying the successful result fails before commit',async()=>{
    await database.query("CREATE TRIGGER reject_completed_notification BEFORE INSERT ON job_notifications WHEN (SELECT state FROM background_jobs WHERE id=NEW.job_id)='completed' BEGIN SELECT RAISE(ABORT,'notification failure'); END");const job=await imported();await imports.queue.processNext();expect((await center.get(1,job.jobId)).status).toBe('failed');expect(await select('SELECT * FROM device_audit_events')).toEqual([]);expect(await select("SELECT id FROM device_references WHERE posDesignation='0002'")).toEqual([]);expect((await center.notifications(1,1,notificationOptions)).items[0].status).toBe('failed');
  });
  it('retries a failed comparison as a new comparison and preserves the earlier failed report',async()=>{
    await database.query("CREATE TRIGGER reject_report BEFORE UPDATE ON document_comparisons WHEN NEW.status='DONE' AND NEW.id<>1 BEGIN SELECT RAISE(ABORT,'publication failure'); END");const first=await comparisons.enqueue(1,5,7,9,randomUUID(),undefined,1);await imports.queue.processNext();expect((await center.get(1,first.jobId)).status).toBe('failed');const old=await comparisons.get(1,5,first.id);await database.query('DROP TRIGGER reject_report');
    const retry=await control(first.jobId,'retry');expect(retry.result.target).toMatchObject({kind:'document_comparison',documentId:5});expect(retry.result.target).not.toMatchObject({comparisonId:first.id});await imports.queue.processNext();expect((await comparisons.get(1,5,first.id)).status).toBe(old.status);expect((await center.get(1,retry.result.id)).status).toBe('completed');
  });
  it('blocks new archive controls but preserves existing repeat receipts and read access',async()=>{
    const job=await imported(),cancelled=await control(job.jobId,'cancel');await database.query("UPDATE projects SET status='archived' WHERE id=1");expect(await center.control(1,job.jobId,'cancel',cancelled.body,user)).toEqual(cancelled.result);await expect(control(job.jobId,'retry')).rejects.toMatchObject({code:'PROJECT_ARCHIVED'});expect((await center.list(1,jobListSchema.parse({}))).total).toBe(1);expect((await center.notifications(1,1,notificationOptions)).total).toBe(1);
  });
  it('authenticates project routes, exposes lightweight results and exact old-job reports, and refuses invented actors',async()=>{
    const app=express();app.use(express.json());app.use('/api/v2/projects',createProjectV2Router(database,root));app.use(errorHandler);const job=await imported(),prefix='/api/v2/projects/1',auth={Authorization:'Bearer user'},current=await center.get(1,job.jobId),body={requestKey:randomUUID(),expectedUpdatedAt:current.updatedAt};
    await request(app).get(prefix+'/jobs').expect(401);await request(app).post(prefix+'/jobs/'+job.jobId+'/cancel').set(auth).send({...body,actorId:2}).expect(400);await request(app).post(prefix+'/jobs/'+job.jobId+'/cancel').set(auth).send(body).expect(202);
    const page=await request(app).get(prefix+'/jobs?state=cancelled&q=0001').set(auth).expect(200);expect(page.body.items[0]).not.toHaveProperty('payload');expect(page.body.items[0].result).not.toHaveProperty('rows');
    await request(app).get(prefix+'/imports/'+job.sessionId+'/jobs/'+job.jobId+'/report').set(auth).expect(200);await request(app).get(prefix+'/job-notifications?userId=2').set(auth).expect(400);await request(app).get('/api/v2/projects/2/jobs/'+job.jobId).set(auth).expect(404);
    const notification=(await request(app).get(prefix+'/job-notifications').set(auth).expect(200)).body.items[0];await request(app).post(prefix+'/job-notifications/'+notification.id+'/read').set(auth).send({}).expect(200);
  });
});
