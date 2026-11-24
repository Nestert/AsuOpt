import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import { randomUUID } from 'crypto';
import express from 'express';
import request from 'supertest';
import { QueryTypes, Sequelize } from 'sequelize';
import { projectFixture } from './fixtures/projects';
import { runVersionedMigrations } from '../src/migrations/runner';
import { documentStorage, DocumentStorage } from '../src/services/DocumentStorage';
import { documentComparisons } from '../src/services/DocumentComparisons';
import { createDocumentSchema, documentVersionSchema, documentListSchema, PdfExtract } from '../src/contracts/documents';
import { createProjectV2Router } from '../src/routes/projectV2Routes';
import { documentCompatibility } from '../src/routes/documentV2Routes';
import { authenticateToken } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/errorHandler';
import { attachRequestContext } from '../src/middleware/requestContext';
import { ProjectCopyService } from '../src/services/ProjectCopyService';

jest.mock('../src/middleware/auth',()=>({authenticateToken:(req:express.Request,res:express.Response,next:express.NextFunction)=>{if(req.headers.authorization==='Bearer user'){req.user={id:1,role:'user',username:'engineer',email:'engineer@test'};next();}else res.status(401).end();}}));
const pdf:PdfExtract={available:true,pageCount:1,pages:[{page:1,text:'24 мА\n30.09.2026',isScanned:false}],warnings:[]};
const file=(text='первая версия',originalname='0001 Чертёж.pdf')=>({originalname,mimetype:'application/pdf',buffer:Buffer.from(text)});
const create=(requestKey=randomUUID())=>createDocumentSchema.parse({name:'0001 Чертёж',description:'Описание',requestKey});
const page=documentListSchema.parse({});
describe('document files, versions and project boundaries (file SQLite)',()=>{
  let database:Sequelize,directory:string,root:string,service:DocumentStorage,app:express.Express;
  const select=<T extends object=Record<string,unknown>>(sql:string,replacements:Record<string,unknown>={})=>database.query<T>(sql,{type:QueryTypes.SELECT,replacements});
  beforeEach(async()=>{
    directory=await fs.mkdtemp(path.join(os.tmpdir(),'asuopt-documents-'));root=path.join(directory,'uploads');database=await projectFixture(path.join(directory,'test.sqlite'));
    await database.query('ALTER TABLE document_versions ADD COLUMN mime_type TEXT');
    for (const column of ["status TEXT DEFAULT 'DONE'","report_json TEXT","warnings TEXT","created_at TEXT","started_at TEXT","finished_at TEXT"]) await database.query(`ALTER TABLE document_comparisons ADD COLUMN ${column}`);
    await fs.mkdir(path.join(root,'documents/5'),{recursive:true});await fs.writeFile(path.join(root,'documents/5/v1.pdf'),'v1');await fs.writeFile(path.join(root,'documents/5/v2.pdf'),'v2');
    await runVersionedMigrations(database);documentComparisons(database,root,jest.fn().mockResolvedValue(pdf));service=documentStorage(database,root);
    app=express();app.use(express.json(),attachRequestContext);app.use('/api/v2/projects',createProjectV2Router(database,root));app.use('/api/documents',authenticateToken,documentCompatibility(database,root));app.use(errorHandler);
  });
  afterEach(async()=>{jest.restoreAllMocks();await service.comparisons.queue.stop();await database.close();await fs.rm(directory,{recursive:true,force:true});});
  it('requires exact scoped PDF versions for inspection and reports unreadable files without mutating history',async()=>{
    const before=await select('SELECT * FROM document_comparisons');
    const prefix='/api/v2/projects/1/documents/5';
    const authenticated=()=>request(app).get(prefix+'/versions/7/text-search').set('Authorization','Bearer user');
    await authenticated().query({q:'24',limit:1000}).expect(400);
    const search=await authenticated().query({q:'24'}).expect('Cache-Control','private, no-store').expect(200);
    expect(search.body).toEqual({status:'unavailable',reason:'invalid_pdf'});
    await request(app).get(prefix+'/versions/999/text-search?q=24').set('Authorization','Bearer user').expect(404);
    await request(app).get(prefix+'/versions/7/text-search?q=24').expect(401);
    await request(app).get('/api/v2/projects/2/documents/5/versions/7/text-search?q=24').set('Authorization','Bearer user').expect(404);
    const graphics=await request(app).get(prefix+'/comparisons/1/graphics').set('Authorization','Bearer user').expect(200);
    expect(graphics.body).toEqual({status:'unavailable',reason:'invalid_pdf'});
    await request(app).get(prefix+'/comparisons/1/graphics/1?layer=raw').set('Authorization','Bearer user').expect(400);
    expect(await select('SELECT * FROM document_comparisons')).toEqual(before);
    const created=await service.create(1,create(),file(),1);
    const stored=await service.download(1,created.document.id,created.version.id);
    await fs.writeFile(stored.file,'tampered');
    await request(app).get(`/api/v2/projects/1/documents/${created.document.id}/versions/${created.version.id}/text-search?q=24`)
      .set('Authorization','Bearer user').expect(409);
  });
  it('inspects only the resolved PDF and page of a scoped device link without writing device history', async () => {
    const headers = { Authorization: 'Bearer user' };
    const root = '/api/v2/projects/1/devices';
    const [device] = await select<{ id: number; updatedAt: string }>(
      'SELECT id,updatedAt FROM device_references WHERE id=101',
    );
    const linked = await request(app).post(`${root}/${device.id}/documents`).set(headers).send({
      documentId: 5, versionId: 7, role: 'passport', page: 1,
    }).expect(201);
    const endpoint = `${root}/${device.id}/documents/${linked.body.id}/field-assistant`;
    const before = await select('SELECT * FROM device_audit_events');
    const reply = await request(app).get(endpoint).set(headers).query({ versionId: 7 })
      .expect('Cache-Control', 'private, no-store').expect(200);
    expect(reply.body).toMatchObject({
      source: { documentId: 5, versionId: 7, lockedPage: 1 }, deviceUpdatedAt: device.updatedAt,
      inspection: { status: 'unavailable', reason: 'invalid_pdf' },
    });
    await request(app).get(endpoint).set(headers).query({ versionId: 7, first: 2 }).expect(409);
    await request(app).get(endpoint).set(headers).query({ versionId: 9 }).expect(409);
    await request(app).get(endpoint.replace('/projects/1/', '/projects/2/')).set(headers).query({ versionId: 7 }).expect(404);
    await request(app).get(endpoint).query({ versionId: 7 }).expect(401);
    await database.query("UPDATE projects SET status='archived' WHERE id=1");
    await request(app).get(endpoint).set(headers).query({ versionId: 7 }).expect(200);
    expect(await select('SELECT * FROM device_audit_events')).toEqual(before);
  });
  it('keeps Cyrillic names and leading zeros, reads scoped pages, and retries an upload without another version',async()=>{
    const input=create(),result=await service.create(1,input,file(),1);
    expect(result).toMatchObject({document:{name:'0001 Чертёж',versionCount:1},version:{filename:'0001 Чертёж.pdf',versionNumber:1,fileSize:file().buffer.length}});
    expect((await service.create(1,input,file(),1)).version.id).toBe(result.version.id);
    await expect(service.create(1,input,file('other'),1)).rejects.toMatchObject({code:'UPLOAD_KEY_CONFLICT'});
    const [version]=await select<{storage_path:string;sha256:string}>('SELECT storage_path,sha256 FROM document_versions WHERE id=:id',{id:result.version.id});
    expect(version.storage_path).toMatch(/^uploads\/document-files\/[\da-f-]+\/file.pdf$/);expect(version.sha256).toHaveLength(64);
    expect(await fs.readFile((await service.download(1,result.document.id,result.version.id)).file,'utf8')).toBe('первая версия');
    expect(await service.list(1,{...page,q:'ЧЕРТЁЖ',limit:1})).toMatchObject({total:2,limit:1,items:[{id:result.document.id}]});
    expect((await service.list(2,page)).items.map(row=>row.id)).toEqual([6]);
    await expect(service.download(2,result.document.id,result.version.id)).rejects.toMatchObject({code:'DOCUMENT_NOT_FOUND'});
    expect((await service.versions(1,result.document.id,page)).items[0].filename).toBe('0001 Чертёж.pdf');
    expect(await select('PRAGMA foreign_key_check')).toEqual([]);
  });
  it('commits the version, comparison and queue together and rejects concurrent stale forms',async()=>{
    const result=await service.create(1,create(),file(),1),input=documentVersionSchema.parse({expectedUpdatedAt:result.document.updatedAt,requestKey:randomUUID()});
    const [first,second]=await Promise.allSettled([service.addVersion(1,result.document.id,input,file('second'),1),service.addVersion(1,result.document.id,{...input,requestKey:randomUUID()},file('third'),1)]);
    expect(first.status).toBe('fulfilled');expect(second).toMatchObject({status:'rejected',reason:{code:'DOCUMENT_VERSION_CONFLICT'}});
    if (first.status!=='fulfilled') throw new Error('Expected upload');
    expect(first.value).toMatchObject({version:{versionNumber:2,comparisonStatus:'PENDING'},comparisonId:expect.any(Number)});
    expect((await service.addVersion(1,result.document.id,input,file('second'),1)).version.id).toBe(first.value.version.id);
    expect(await select('SELECT state FROM background_jobs')).toEqual([{state:'queued'}]);
    await service.comparisons.queue.processNext();expect((await service.comparisons.get(1,result.document.id,first.value.comparisonId!)).status).toBe('DONE');
    expect(await select('SELECT version_number FROM document_versions WHERE document_id=:id ORDER BY version_number',{id:result.document.id})).toEqual([{version_number:1},{version_number:2}]);
  });
  it.each(['version','job'])('rolls back rows and new files when the %s insert fails, then permits retry',async(kind)=>{
    const result=await service.create(1,create(),file(),1),input=documentVersionSchema.parse({expectedUpdatedAt:result.document.updatedAt,requestKey:randomUUID()});
    const table=kind==='version'?'document_versions':'background_jobs';
    await database.query(`CREATE TRIGGER reject_upload BEFORE INSERT ON ${table} BEGIN SELECT RAISE(ABORT,'forced upload failure'); END`);
    await expect(service.addVersion(1,result.document.id,input,file('second'),1)).rejects.toThrow();
    expect(await select('SELECT COUNT(*) AS total FROM document_versions WHERE document_id=:id',{id:result.document.id})).toEqual([{total:1}]);
    expect((await service.detail(1,result.document.id)).updatedAt).toBe(result.document.updatedAt);
    expect(await select('SELECT id FROM background_jobs')).toEqual([]);expect(await select('SELECT id FROM document_comparisons WHERE document_id=:id',{id:result.document.id})).toEqual([]);
    await expect(fs.stat(path.join(root,'document-files',input.requestKey!))).rejects.toMatchObject({code:'ENOENT'});
    await database.query('DROP TRIGGER reject_upload');expect((await service.addVersion(1,result.document.id,input,file('second'),1)).version.versionNumber).toBe(2);
  });
  it('removes an incomplete create rather than leaving a document without a version',async()=>{
    await database.query("CREATE TRIGGER reject_create BEFORE INSERT ON document_versions BEGIN SELECT RAISE(ABORT,'forced create failure'); END");
    const input=create();await expect(service.create(1,input,file(),1)).rejects.toThrow();
    expect(await select('SELECT COUNT(*) AS total FROM documents')).toEqual([{total:2}]);
    expect(await fs.readdir(path.join(root,'document-files'))).toEqual([]);
    expect(await select('SELECT state FROM storage_operations WHERE id=:id',{id:input.requestKey})).toEqual([{state:'discarded'}]);
  });
  it('keeps committed files when response construction fails and returns the same version on retry',async()=>{
    const input=create();
    const response=jest.spyOn(service as unknown as {uploadResult:()=>Promise<unknown>},'uploadResult').mockRejectedValueOnce(new Error('failed response read'));
    await expect(service.create(1,input,file(),1)).rejects.toThrow('failed response read');response.mockRestore();
    expect(await select('SELECT state FROM storage_operations WHERE id=:id',{id:input.requestKey})).toEqual([{state:'committed'}]);
    expect(await fs.readFile(path.join(root,'document-files',input.requestKey!,'file.pdf'),'utf8')).toBe('первая версия');
    const retry=await service.create(1,input,file(),1);expect(retry.document.versionCount).toBe(1);
    expect(await select('SELECT COUNT(*) AS total FROM documents')).toEqual([{total:3}]);
  });
  it('recovers staged files after reopening SQLite and keeps committed versions',async()=>{
    const committed=await service.create(1,create(),file(),1),id=randomUUID(),relative=`document-files/${id}`;
    await fs.mkdir(path.join(root,relative));await fs.writeFile(path.join(root,relative,'partial.pdf'),'partial');
    await database.query("INSERT INTO storage_operations(id,kind,state,relative_path,created_at,updated_at) VALUES(:id,'document_upload','staged',:relative,'old','old')",{replacements:{id,relative}});
    await database.close();database=new Sequelize({dialect:'sqlite',storage:path.join(directory,'test.sqlite'),logging:false});service=documentStorage(database,root);await service.recover();
    await expect(fs.stat(path.join(root,relative))).rejects.toMatchObject({code:'ENOENT'});
    expect(await service.download(1,committed.document.id,committed.version.id)).toMatchObject({filename:'0001 Чертёж.pdf'});
    expect(await select('SELECT state FROM storage_operations WHERE id=:id',{id})).toEqual([{state:'discarded'}]);
  });
  it('never deletes files before the row transaction commits and preserves referenced shared files',async()=>{
    await database.query("CREATE TRIGGER reject_delete BEFORE DELETE ON documents BEGIN SELECT RAISE(ABORT,'forced delete failure'); END");
    await expect(service.remove(1,5,'original')).rejects.toThrow();expect(await fs.readFile(path.join(root,'documents/5/v1.pdf'),'utf8')).toBe('v1');
    expect((await service.versions(1,5,page)).total).toBe(2);await database.query('DROP TRIGGER reject_delete');
    await database.query("INSERT INTO document_versions(document_id,version_number,filename,storage_path) VALUES(6,1,'shared.pdf','uploads/documents/5/v1.pdf')");
    expect(await service.remove(1,5,'original')).toMatchObject({cleanupPending:false});
    expect(await fs.readFile(path.join(root,'documents/5/v1.pdf'),'utf8')).toBe('v1');await expect(fs.stat(path.join(root,'documents/5/v2.pdf'))).rejects.toMatchObject({code:'ENOENT'});
    expect(await select('SELECT id FROM document_comparisons')).toEqual([]);expect(await select('SELECT state FROM storage_operations')).toEqual([{state:'cleaned'}]);
  });
  it('persists a failed file cleanup and finishes it after restarting',async()=>{
    const unlink=jest.spyOn(fs,'unlink').mockRejectedValueOnce(new Error('temporary disk error'));
    expect(await service.remove(1,5,'original')).toMatchObject({cleanupPending:true});
    expect(await select("SELECT state FROM storage_operations WHERE kind='document_delete'")).toEqual([{state:'committed'}]);expect(await select('SELECT id FROM documents WHERE id=5')).toEqual([]);
    unlink.mockRestore();await database.close();database=new Sequelize({dialect:'sqlite',storage:path.join(directory,'test.sqlite'),logging:false});service=documentStorage(database,root);await service.recover();
    await expect(fs.stat(path.join(root,'documents/5/v1.pdf'))).rejects.toMatchObject({code:'ENOENT'});expect(await select("SELECT state FROM storage_operations WHERE kind='document_delete'")).toEqual([{state:'cleaned'}]);
  });
  it('deletes running comparison jobs without allowing their report to reappear',async()=>{
    let release!:(_result:PdfExtract)=>void,started!:()=>void;const start=new Promise<void>(resolve=>started=resolve);
    // Replace the registered handler on the same, still stopped queue.
    const comparisons=documentComparisons(database,root);
    comparisons.queue.register('document_comparison',{run:async()=>{started();await new Promise<PdfExtract>(resolve=>release=resolve);return {result:'late',commit:async transaction=>{await database.query("INSERT INTO document_comparisons(id,document_id,status) VALUES(99,5,'DONE')",{transaction});}};}});
    await comparisons.enqueue(1,5,7,9);const running=comparisons.queue.processNext();await start;
    await service.remove(1,5,'original');release(pdf);await running;
    expect(await select('SELECT id FROM document_comparisons')).toEqual([]);expect(await select('SELECT id FROM background_jobs')).toEqual([]);
  });
  it('downloads copied versions from the configured root and rejects tampered or symlinked files',async()=>{
    const copy=await new ProjectCopyService(database,root).copy(1,{name:'Copy',code:'COPY'},1);
    const [doc]=await select<{id:number}>('SELECT id FROM documents WHERE project_id=:id',{id:copy.projectId}),versions=await service.versions(copy.projectId,doc.id,page);
    expect(await fs.readFile((await service.download(copy.projectId,doc.id,versions.items[0].id)).file,'utf8')).toBe('v2');
    const result=await service.create(1,create(),file(),1),download=await service.download(1,result.document.id,result.version.id);
    await fs.writeFile(download.file,'wrong content');await expect(service.download(1,result.document.id,result.version.id)).rejects.toMatchObject({code:'DOCUMENT_FILE_CHANGED'});
    // Same-length corruption must also stop copying, before the new project is committed.
    await fs.writeFile(download.file,Buffer.alloc(file().buffer.length,65));
    await expect(new ProjectCopyService(database,root).copy(1,{name:'Corrupt',code:'CORRUPT'},1)).rejects.toMatchObject({code:'DOCUMENT_FILE_CHANGED'});
    expect(await select("SELECT id FROM projects WHERE code='CORRUPT'")).toEqual([]);
    await fs.rm(download.file);await fs.symlink(path.join(root,'documents/5/v1.pdf'),download.file);await expect(service.download(1,result.document.id,result.version.id)).rejects.toMatchObject({code:'DOCUMENT_STORAGE_INVALID'});
    await expect(service.remove(1,result.document.id,result.document.updatedAt)).rejects.toMatchObject({code:'DOCUMENT_STORAGE_INVALID'});
  });
  it('adapts legacy create, update, upload, comparison download and delete to the same scoped storage',async()=>{
    const key=randomUUID().toUpperCase();
    const created=await request(app).post('/api/documents').set('Authorization','Bearer user').field('projectId','1').field('name','0002 Схема').field('requestKey',key).attach('file',Buffer.from('one'),{filename:'0002 Схема.pdf',contentType:'application/pdf'}).expect(201);
    expect(created.body).toMatchObject({projectId:1,versionCount:1,versions:[{filename:'0002 Схема.pdf',versionNumber:1}]});
    expect(await select('SELECT id FROM storage_operations WHERE kind=\'document_upload\'')).toEqual([{id:key.toLowerCase()}]);
    const updated=await request(app).put(`/api/documents/${created.body.id}?projectId=1`).set('Authorization','Bearer user').send({name:'Схема обновлена',expectedUpdatedAt:created.body.updatedAt}).expect(200);
    const version=await request(app).post(`/api/documents/${created.body.id}/versions?projectId=1`).set('Authorization','Bearer user').field('expectedUpdatedAt',updated.body.updatedAt).attach('file',Buffer.from('two'),{filename:'0002 Схема.pdf',contentType:'application/pdf'}).expect(201);
    expect(version.body).toMatchObject({versionNumber:2,comparisonStatus:'PENDING',comparisonId:expect.any(Number)});
    await service.comparisons.queue.processNext();
    const comparison=await request(app).get(`/api/documents/${created.body.id}/versions/${version.body.id}/comparison?projectId=1`).set('Authorization','Bearer user').expect(200);
    expect(comparison.body).toMatchObject({status:'DONE',baseVersion:{versionNumber:1},targetVersion:{versionNumber:2}});
    const report=await request(app).get(`/api/documents/${created.body.id}/comparisons/${version.body.comparisonId}/download?projectId=1&format=txt`).set('Authorization','Bearer user').expect(200);expect(report.text).toContain('Сравнено страниц: 1 из 1');
    const document=await service.detail(1,created.body.id);
    await request(app).delete(`/api/documents/${created.body.id}?projectId=1`).set('Authorization','Bearer user').send({expectedUpdatedAt:document.updatedAt}).expect(200);
    await expect(service.detail(1,created.body.id)).rejects.toMatchObject({code:'DOCUMENT_NOT_FOUND'});
  });
  it('enforces authenticated v2/legacy project context, file validation, conflicts and archive protection',async()=>{
    await request(app).get('/api/v2/projects/1/documents').expect(401);
    await request(app).get('/api/documents/5/versions').set('Authorization','Bearer user').expect(400);
    await request(app).get('/api/documents/5/versions?projectId=2').set('Authorization','Bearer user').expect(404);
    const response=await request(app).post('/api/v2/projects/1/documents').set('Authorization','Bearer user').field('name','0001 Чертёж').field('requestKey',randomUUID()).attach('file',Buffer.from('pdf'),{filename:'0001 Чертёж.pdf',contentType:'application/pdf'}).expect(201);
    expect(response.body.version.filename).toBe('0001 Чертёж.pdf');
    await request(app).get(`/api/v2/projects/1/documents/${response.body.document.id}/versions/${response.body.version.id}/download`).set('Authorization','Bearer user').expect('Cache-Control','private, no-store').expect(200);
    await request(app).post('/api/v2/projects/1/documents').set('Authorization','Bearer user').field('name','Other').field('projectId','2').attach('file',Buffer.from('pdf'),'other.pdf').expect(400);
    await request(app).post('/api/v2/projects/1/documents').set('Authorization','Bearer user').field('name','Empty').expect(400);
    await request(app).put(`/api/v2/projects/1/documents/${response.body.document.id}`).set('Authorization','Bearer user').send({name:'updated',expectedUpdatedAt:'stale'}).expect(409);
    await database.query("UPDATE projects SET status='archived' WHERE id=1");
    await request(app).get('/api/v2/projects/1/documents').set('Authorization','Bearer user').expect(200);
    await request(app).delete('/api/v2/projects/1/documents/5').set('Authorization','Bearer user').send({expectedUpdatedAt:'original'}).expect(409);
    await request(app).post('/api/v2/projects/1/documents').set('Authorization','Bearer user').field('name','Archive').attach('file',Buffer.from('pdf'),'archive.pdf').expect(409);
    await database.query('DELETE FROM schema_migrations WHERE version=10');
    await request(app).post('/api/documents').set('Authorization','Bearer user').field('projectId','1').field('name','blocked').attach('file',Buffer.from('pdf'),'blocked.pdf').expect(503);
  });
});
