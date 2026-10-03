import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import { randomUUID } from 'crypto';
import express from 'express';
import request from 'supertest';
import { QueryTypes,Sequelize } from 'sequelize';
import { projectFixture } from './fixtures/projects';
import { runVersionedMigrations } from '../src/migrations/runner';
import { documentComparisons,DocumentComparisons } from '../src/services/DocumentComparisons';
import { PdfExtract } from '../src/contracts/documents';
import { errorHandler } from '../src/middleware/errorHandler';
import { attachRequestContext } from '../src/middleware/requestContext';
import { createProjectV2Router } from '../src/routes/projectV2Routes';
jest.mock('../src/middleware/auth',()=>({authenticateToken:(req:express.Request,res:express.Response,next:express.NextFunction)=>{if(req.headers.authorization==='Bearer user'){req.user={id:1,role:'user',username:'engineer',email:'engineer@test'};next();}else res.status(401).end();}}));
const extracted:PdfExtract={available:true,pageCount:1,pages:[{page:1,text:'24 мА\n30.09.2026',isScanned:false}],warnings:[]};
describe('persistent single-processor document comparisons (file SQLite)',()=>{
  let database:Sequelize,directory:string,root:string,service:DocumentComparisons,extractor:jest.Mock<Promise<PdfExtract>,[string]>;
  const select=<T extends object=Record<string,unknown>>(sql:string,replacements:Record<string,unknown>={})=>database.query<T>(sql,{type:QueryTypes.SELECT,replacements});
  beforeEach(async()=>{
    directory=await fs.mkdtemp(path.join(os.tmpdir(),'asuopt-background-'));root=path.join(directory,'uploads');database=await projectFixture(path.join(directory,'test.sqlite'));
    for(const column of ["status TEXT DEFAULT 'DONE'","report_json TEXT","warnings TEXT","created_at TEXT","started_at TEXT","finished_at TEXT"])await database.query(`ALTER TABLE document_comparisons ADD COLUMN ${column}`);
    await fs.mkdir(path.join(root,'documents/5'),{recursive:true});await fs.writeFile(path.join(root,'documents/5/v1.pdf'),'pdf1');await fs.writeFile(path.join(root,'documents/5/v2.pdf'),'pdf2');
    await runVersionedMigrations(database);extractor=jest.fn().mockResolvedValue(extracted);service=documentComparisons(database,root,extractor);
  });
  afterEach(async()=>{await service.queue.stop();await database.close();await fs.rm(directory,{recursive:true,force:true});});
  it('enqueues once, enforces project/document version boundaries and publishes the report with the job acknowledgement',async()=>{
    const [first,second]=await Promise.all([service.enqueue(1,5,7,9),service.enqueue(1,5,7,9)]);expect(first.id).toBe(second.id);expect(await select('SELECT COUNT(*) AS total FROM background_jobs')).toEqual([{total:1}]);
    await expect(service.enqueue(2,5,7,9)).rejects.toMatchObject({code:'DOCUMENT_NOT_FOUND'});await expect(service.enqueue(1,5,7,7)).rejects.toMatchObject({code:'COMPARISON_SAME_VERSION'});
    await expect(service.enqueue(1,6,7,9)).rejects.toMatchObject({code:'DOCUMENT_NOT_FOUND'});await expect(service.enqueue(1,5,7,999)).rejects.toMatchObject({code:'VERSION_NOT_FOUND'});
    expect(await service.queue.processNext()).toBe(true);expect(await service.get(1,5,first.id)).toMatchObject({status:'DONE',reportJson:{changedPages:0,comparedPages:1}});
    expect(await select('SELECT state,completed,total,attempts FROM background_jobs')).toEqual([{state:'completed',completed:2,total:2,attempts:1}]);expect(await service.queue.processNext()).toBe(false);expect(extractor).toHaveBeenCalledTimes(2);
    expect((await select('SELECT report_text,status FROM document_comparisons WHERE id=1'))[0]).toEqual({report_text:'Comparison must not be copied',status:'DONE'});
    const key=randomUUID(),retry=await service.enqueue(1,5,7,9,key);expect(retry.id).not.toBe(first.id);expect((await service.enqueue(1,5,7,9,key)).id).toBe(retry.id);
    await expect(service.enqueue(1,5,9,7,key)).rejects.toMatchObject({code:'JOB_KEY_CONFLICT'});
  });
  it('exposes actual running progress and prevents a second concurrent handler',async()=>{
    let release!:(_value:PdfExtract)=>void,started!:()=>void;const start=new Promise<void>(resolve=>started=resolve);
    extractor.mockImplementationOnce(()=>{started();return new Promise(resolve=>release=resolve);});const comparison=await service.enqueue(1,5,7,9);const running=service.queue.processNext();await start;
    expect(await select('SELECT state,stage,completed,total FROM background_jobs')).toEqual([{state:'running',stage:'extracting_base',completed:0,total:2}]);
    await expect(service.queue.processNext()).rejects.toThrow('already running');release(extracted);await running;expect((await service.get(1,5,comparison.id)).status).toBe('DONE');
  });
  it('recovers running jobs after reopening SQLite and adopts legacy unfinished comparisons',async()=>{
    const comparison=await service.enqueue(1,5,7,9);await database.query("UPDATE background_jobs SET state='running',attempts=1");await database.query("UPDATE document_comparisons SET status='RUNNING' WHERE id=:id",{replacements:{id:comparison.id}});
    await database.close();database=new Sequelize({dialect:'sqlite',storage:path.join(directory,'test.sqlite'),logging:false});service=documentComparisons(database,root,extractor);
    await service.adoptInterrupted();await service.queue.recover();expect((await service.get(1,5,comparison.id)).status).toBe('PENDING');await service.queue.processNext();expect(await select('SELECT state,attempts FROM background_jobs')).toEqual([{state:'completed',attempts:2}]);
    await database.query("UPDATE document_comparisons SET status='RUNNING' WHERE id=1");await service.adoptInterrupted();await service.queue.recover();await service.queue.processNext();expect((await service.get(1,5,1)).status).toBe('DONE');expect(await select('PRAGMA foreign_key_check')).toEqual([]);
  });
  it('marks unextractable files unavailable and mixed coverage partial rather than DONE',async()=>{
    extractor.mockRejectedValueOnce(new Error('Missing Python')).mockResolvedValueOnce(extracted);const unavailable=await service.enqueue(1,5,7,9);await service.queue.processNext();expect((await service.get(1,5,unavailable.id)).status).toBe('UNAVAILABLE');
    extractor.mockResolvedValueOnce({...extracted,pageCount:2,pages:[...extracted.pages,{page:2,text:'',isScanned:true}]}).mockResolvedValueOnce({...extracted,pageCount:2,pages:[...extracted.pages,{page:2,text:'25',isScanned:false}]});
    const partial=await service.enqueue(1,5,9,7);await service.queue.processNext();expect((await service.get(1,5,partial.id)).status).toBe('PARTIAL');
  });
  it('rolls back result publication on failure and records FAILED with no false acknowledgement',async()=>{
    const comparison=await service.enqueue(1,5,7,9);await database.query("CREATE TRIGGER reject_report BEFORE UPDATE ON document_comparisons WHEN NEW.status='DONE' AND NEW.id<>1 BEGIN SELECT RAISE(ABORT,'failed publication'); END");
    await service.queue.processNext();expect(await select('SELECT state,result FROM background_jobs')).toEqual([{state:'failed',result:null}]);expect(await service.get(1,5,comparison.id)).toMatchObject({status:'FAILED',reportText:null});
  });
  it('provides authenticated scoped v2 scheduling, project job reads and archive protection',async()=>{
    const app=express();app.use(express.json(),attachRequestContext);app.use('/api/v2/projects',createProjectV2Router(database,root));app.use(errorHandler);
    const response=await request(app).post('/api/v2/projects/1/documents/5/comparisons').set('Authorization','Bearer user').send({baseVersionId:7,targetVersionId:9}).expect(202);
    await request(app).get(`/api/v2/projects/1/documents/5/comparisons/${response.body.id}`).set('Authorization','Bearer user').expect(200);
    await request(app).get(`/api/v2/projects/2/documents/5/comparisons/${response.body.id}`).set('Authorization','Bearer user').expect(404);
    const [job]=await select<{id:string}>('SELECT id FROM background_jobs');await request(app).get(`/api/v2/projects/1/jobs/${job.id}`).set('Authorization','Bearer user').expect(200);await request(app).get(`/api/v2/projects/2/jobs/${job.id}`).set('Authorization','Bearer user').expect(404);await request(app).get(`/api/v2/projects/1/jobs/${job.id}`).expect(401);
    await database.query("UPDATE projects SET status='archived' WHERE id=1");await request(app).post('/api/v2/projects/1/documents/5/comparisons').set('Authorization','Bearer user').send({baseVersionId:9,targetVersionId:7}).expect(409);
  });
});
