import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { QueryTypes, Sequelize } from 'sequelize';
import express from 'express';
import request from 'supertest';
import { projectFixture } from './fixtures/projects';
import { runVersionedMigrations } from '../src/migrations/runner';
import { DatabaseMaintenance } from '../src/services/DatabaseMaintenance';
import { createMaintenanceRouter, databaseMaintenanceCompatibility, projectRemovalCompatibility } from '../src/routes/maintenanceRoutes';
import { createProjectV2Router } from '../src/routes/projectV2Routes';
import { attachRequestContext } from '../src/middleware/requestContext';
import { errorHandler } from '../src/middleware/errorHandler';
import { documentStorage } from '../src/services/DocumentStorage';
import { documentComparisons, DocumentComparisons } from '../src/services/DocumentComparisons';
import { ProjectDeviceWriter } from '../src/services/ProjectDeviceWriter';
import type { MaintenanceScope, MaintenanceApply } from '../src/contracts/maintenance';
import { authenticateToken, requireAdmin } from '../src/middleware/auth';
jest.mock('../src/middleware/auth',()=>({
  ...jest.requireActual('../src/middleware/auth'),
  authenticateToken:(req:express.Request,_res:express.Response,next:express.NextFunction)=>{
    const role=req.headers.authorization?.replace('Bearer ','');if(role==='admin'||role==='user'){req.user={id:1,role,username:role,email:'test@example.test'};next();}else next(Object.assign(new Error('Login required'),{statusCode:401,code:'UNAUTHORIZED'}));
  },
}));
describe('administrative maintenance, deletion and recovery (file SQLite)',()=>{
  let db:Sequelize,root:string,directory:string,service:DatabaseMaintenance,http:express.Express;
  const select=<T extends object=Record<string,unknown>>(sql:string)=>db.query<T>(sql,{type:QueryTypes.SELECT});
  const input=async(scope:MaintenanceScope):Promise<MaintenanceApply>=>{const preview=await service.preview(scope);return{scope,previewToken:preview.previewToken,confirmation:preview.confirmation,requestKey:randomUUID()};};
  beforeEach(async()=>{
    directory=await fs.mkdtemp(path.join(os.tmpdir(),'asuopt-maintenance-'));root=path.join(directory,'uploads');db=await projectFixture(path.join(directory,'database.sqlite'));
    for(const column of ["status TEXT DEFAULT 'DONE'",'warnings TEXT','report_json TEXT','created_at TEXT','started_at TEXT','finished_at TEXT'])await db.query(`ALTER TABLE document_comparisons ADD COLUMN ${column}`);
    await fs.mkdir(path.join(root,'documents/5'),{recursive:true});for(const n of[1,2])await fs.writeFile(path.join(root,`documents/5/v${n}.pdf`),'version'+n);
    await runVersionedMigrations(db);await new ProjectDeviceWriter(db).create(2,{device:{posDesignation:'0001',deviceType:'Датчик',dataCategory:'unknown'}});service=new DatabaseMaintenance(db,root);
    http=express();http.use(express.json(),attachRequestContext);http.use('/api/v2/admin',createMaintenanceRouter(db,root));http.use('/api/v2/projects',createProjectV2Router(db,root));
    http.use('/api/database',authenticateToken,requireAdmin,databaseMaintenanceCompatibility(db,root),(_req,res)=>{res.status(599).end();});
    http.use('/api/projects',authenticateToken,projectRemovalCompatibility(db,root),(_req,res)=>{res.status(599).end();});http.use(errorHandler);
  });
  afterEach(async()=>{jest.restoreAllMocks();await documentComparisons(db,root).queue.stop();await db.close();await fs.rm(directory,{recursive:true,force:true});});
  it('requires admin on reads/writes, refuses global legacy wipes, and shows counts without table contents',async()=>{
    await request(http).get('/api/v2/admin/overview').set('Authorization','Bearer user').expect(403);
    await request(http).post('/api/v2/admin/preview').set('Authorization','Bearer user').send({action:'project_delete',projectId:1}).expect(403);
    const overview=(await request(http).get('/api/v2/admin/overview').set('Authorization','Bearer admin').expect(200)).body;
    expect(overview).toMatchObject({integrity:['ok'],foreignKeyViolations:0,pendingFileDeletions:0});expect(overview.tables).toContainEqual({name:'device_references',count:2});expect(overview.tables.every((row:object)=>Object.keys(row).sort().join(',')==='count,name')).toBe(true);
    await request(http).delete('/api/database/tables/projects').set('Authorization','Bearer admin').expect(410);await request(http).get('/api/database/tables').set('Authorization','Bearer admin').expect(200);
    await request(http).delete('/api/projects/1?force=true').set('Authorization','Bearer user').expect(403);
    await request(http).post('/api/v2/admin/preview').set('Authorization','Bearer admin').send({action:'project_devices'}).expect(400);
  });
  it('clears only project assignments, retains manual exclusions, and refreshes shared totals',async()=>{
    const [other]=await select<{id:number}>('SELECT id FROM device_references WHERE project_id=2');await new ProjectDeviceWriter(db).assignSignal(2,other.id,11,10);
    const result=await service.apply(await input({action:'project_assignments',projectId:1}),1);expect(result.counts.assignments).toBe(2);
    expect(await select('SELECT project_id,count FROM device_signals')).toEqual([{project_id:2,count:10}]);expect(await select('SELECT deviceReferenceId,signalId FROM device_signal_overrides ORDER BY signalId')).toEqual([{deviceReferenceId:101,signalId:11},{deviceReferenceId:101,signalId:12}]);expect(await select('SELECT totalCount FROM signals WHERE id=11')).toEqual([{totalCount:10}]);expect(await select('SELECT COUNT(*) AS total FROM device_references')).toEqual([{total:2}]);
  });
  it('clears devices with parent links and parameters atomically, retaining projects, documents and retired history',async()=>{
    await new ProjectDeviceWriter(db).create(1,{device:{posDesignation:'CHILD',deviceType:'Клапан',dataCategory:'zra',parentDeviceReferenceId:101},zra:{medium:'Вода'}});
    await service.apply(await input({action:'project_devices',projectId:1}),1);expect(await select('SELECT project_id FROM device_references')).toEqual([{project_id:2}]);expect(await select('SELECT COUNT(*) AS total FROM kips')).toEqual([{total:0}]);expect(await select('SELECT COUNT(*) AS total FROM zras')).toEqual([{total:0}]);expect(await select('SELECT COUNT(*) AS total FROM documents')).toEqual([{total:2}]);expect(await select('SELECT COUNT(*) AS total FROM devices')).toEqual([{total:1}]);expect(await select('PRAGMA foreign_key_check')).toEqual([]);
  });
  it('refuses stale previews, incorrect confirmation, archived clears and deletion of DEFAULT',async()=>{
    const checked=await input({action:'project_delete',projectId:1});await db.query("UPDATE kips SET measureUnit='бар' WHERE id=5");await expect(service.apply(checked,1)).rejects.toMatchObject({code:'MAINTENANCE_CHANGED'});
    const fresh=await input({action:'project_delete',projectId:1});await expect(service.apply({...fresh,confirmation:'wrong'},1)).rejects.toMatchObject({code:'MAINTENANCE_CONFIRMATION'});
    await db.query("UPDATE projects SET status='archived' WHERE id=1");await expect(service.preview({action:'project_devices',projectId:1})).rejects.toMatchObject({code:'PROJECT_ARCHIVED'});expect((await service.preview({action:'project_delete',projectId:1})).counts.versions).toBe(2);
    await db.query("UPDATE projects SET code='DEFAULT' WHERE id=1");await expect(service.preview({action:'project_delete',projectId:1})).rejects.toMatchObject({code:'DEFAULT_PROJECT_PROTECTED'});
  });
  it('deletes all project data and independent files, preserves other projects/global profiles, and retries the same receipt',async()=>{
    await db.query("INSERT INTO background_jobs(id,project_id,kind,idempotency_key,payload,state,stage,created_at,updated_at) VALUES('job',1,'device_import','job','{}','queued','queued','stamp','stamp')");
    await db.query("INSERT INTO import_sessions(id,project_id,filename,format,sha256,source,created_by,created_at,job_id) VALUES('import',1,'a.csv','csv','sha',X'01',1,'stamp','job')");
    const checked=await input({action:'project_delete',projectId:1}),result=await service.apply(checked,1);expect(result).toMatchObject({cleanupPending:false,counts:{devices:1,legacyDevices:1,documents:1,versions:2,comparisons:1,jobs:1,imports:1}});
    expect(await service.apply(checked,1)).toEqual(result);await expect(service.apply({...checked,confirmation:'P2'},1)).rejects.toMatchObject({code:'MAINTENANCE_KEY_CONFLICT'});
    for(const table of ['devices','device_identity_map','kips','device_signals','document_versions','document_comparisons','background_jobs','import_sessions','device_type_signals'])expect(await select(`SELECT COUNT(*) AS total FROM ${table}`)).toEqual([{total:0}]);
    expect(await select('SELECT id FROM projects')).toEqual([{id:2}]);expect(await select('SELECT id FROM documents')).toEqual([{id:6}]);expect(await select('SELECT id FROM signal_generation_profiles')).toEqual([{id:59}]);expect(await select('SELECT COUNT(*) AS total FROM signals')).toEqual([{total:2}]);expect(await select('PRAGMA foreign_key_check')).toEqual([]);await expect(fs.stat(path.join(root,'documents/5/v1.pdf'))).rejects.toMatchObject({code:'ENOENT'});
  });
  it('rolls back all rows, receipts and manifests on a SQL failure, leaving files intact',async()=>{
    await db.query("CREATE TRIGGER reject_project_delete BEFORE DELETE ON projects WHEN OLD.id=1 BEGIN SELECT RAISE(ABORT,'failure'); END");await expect(service.apply(await input({action:'project_delete',projectId:1}),1)).rejects.toThrow();
    expect(await select('SELECT COUNT(*) AS total FROM device_references')).toEqual([{total:2}]);expect(await select('SELECT COUNT(*) AS total FROM document_versions')).toEqual([{total:2}]);expect(await select('SELECT * FROM storage_operations')).toEqual([]);expect(await select('SELECT * FROM maintenance_operations')).toEqual([]);expect(await fs.readFile(path.join(root,'documents/5/v1.pdf'),'utf8')).toBe('version1');
  });
  it.each(['uploads/documents/5/v1.pdf','uploads\\documents\\5\\v1.pdf','uploads/documents//5/./v1.pdf'])('keeps a shared file (%s), records cleanup failures, and recovers after reopening',async sharedPath=>{
    await db.query("INSERT INTO document_versions(document_id,version_number,filename,storage_path) VALUES(6,1,'shared.pdf',:sharedPath)",{replacements:{sharedPath}});
    const fail=jest.spyOn(fs,'unlink').mockRejectedValueOnce(Object.assign(new Error('busy'),{code:'EACCES'}));const checked=await input({action:'project_delete',projectId:1});expect((await service.apply(checked,1)).cleanupPending).toBe(true);fail.mockRestore();
    expect(await fs.readFile(path.join(root,'documents/5/v1.pdf'),'utf8')).toBe('version1');expect((await service.overview()).pendingFileDeletions).toBe(1);
    await db.close();db=new Sequelize({dialect:'sqlite',storage:path.join(directory,'database.sqlite'),logging:false});service=new DatabaseMaintenance(db,root);await documentStorage(db,root).recover();expect((await service.apply(checked,1)).cleanupPending).toBe(false);await expect(fs.stat(path.join(root,'documents/5/v2.pdf'))).rejects.toMatchObject({code:'ENOENT'});expect(await fs.readFile(path.join(root,'documents/5/v1.pdf'),'utf8')).toBe('version1');expect(await select('PRAGMA foreign_key_check')).toEqual([]);
  });
  it('deletes running comparisons without allowing the in-memory handler to publish resurrected data',async()=>{
    let started!:()=>void,release!:()=>void;const start=new Promise<void>(resolve=>started=resolve),wait=new Promise<void>(resolve=>release=resolve);
    const comparisons=new DocumentComparisons(db,root,async()=>{started();await wait;return{available:true,pageCount:1,pages:[{page:1,text:'24 В',isScanned:false}],warnings:[]};});
    await comparisons.enqueue(1,5,7,9);const running=comparisons.queue.processNext();await start;await service.apply(await input({action:'project_delete',projectId:1}),1);release();await running;
    expect(await select('SELECT * FROM background_jobs')).toEqual([]);expect(await select('SELECT * FROM document_comparisons')).toEqual([]);expect(await select('SELECT * FROM projects WHERE id=1')).toEqual([]);
  });
  it('protects used signals across projects and removes only unused catalog rows',async()=>{
    await db.query("INSERT INTO signals VALUES(99,'DI','Свободный',0,'Общий')");await db.query('INSERT INTO device_signal_overrides VALUES(101,99)');const checked=await input({action:'unused_signals'});expect((await service.preview(checked.scope)).counts.signals).toBe(1);
    await service.apply(checked,1);expect(await select('SELECT id FROM signals ORDER BY id')).toEqual([{id:11},{id:12}]);expect(await select('SELECT * FROM device_signal_overrides')).toEqual([]);expect(await select('SELECT COUNT(*) AS total FROM device_signals')).toEqual([{total:2}]);
  });
  it('blocks clears with pending imports and unsafe paths; adapts authorized legacy and v2 project deletion',async()=>{
    await db.query("INSERT INTO background_jobs(id,project_id,kind,idempotency_key,payload,state,stage,created_at,updated_at) VALUES('job',1,'device_import','job','{}','running','running','stamp','stamp')");await expect(service.preview({action:'project_devices',projectId:1})).rejects.toMatchObject({code:'PROJECT_IMPORT_PENDING'});await db.query('DELETE FROM background_jobs');
    await db.query("UPDATE document_versions SET storage_path='uploads/../outside' WHERE id=9");await expect(service.preview({action:'project_delete',projectId:1})).rejects.toMatchObject({code:'DOCUMENT_STORAGE_INVALID'});await db.query("UPDATE document_versions SET storage_path='uploads/documents/5/v2.pdf' WHERE id=9");
    const preview=(await request(http).get('/api/v2/projects/1/delete/preview').set('Authorization','Bearer admin').expect(200)).body;const body={previewToken:preview.previewToken,confirmation:preview.confirmation,requestKey:randomUUID()};
    await request(http).delete('/api/projects/1?force=true').set('Authorization','Bearer admin').send(body).expect(200);await request(http).delete('/api/v2/projects/1').set('Authorization','Bearer admin').send(body).expect(200);
    await db.query('DELETE FROM schema_migrations WHERE version=12');await request(http).delete('/api/database/tables/signals').set('Authorization','Bearer admin').expect(503);
  });
});
