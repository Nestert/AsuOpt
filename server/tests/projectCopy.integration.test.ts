import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import express from 'express';
import request from 'supertest';
import { createProjectV2Router } from '../src/routes/projectV2Routes';
import { projectCopyHandler, templateCreationHandler } from '../src/routes/projectCopyHandler';
import { errorHandler } from '../src/middleware/errorHandler';
import { authenticateToken } from '../src/middleware/auth';
import { attachRequestContext } from '../src/middleware/requestContext';
import { randomUUID } from 'crypto';
import { QueryTypes, Sequelize } from 'sequelize';
import { runVersionedMigrations } from '../src/migrations/runner';
import { projectFixture } from './fixtures/projects';
import { ProjectEngineeringParameters } from '../src/services/ProjectEngineeringParameters';
import { ProjectControlLoops } from '../src/services/ProjectControlLoops';
import { SignalInstances } from '../src/services/SignalInstances';
import { ProjectCopyService } from '../src/services/ProjectCopyService';
import { fileHash } from '../src/storage/files';

jest.mock('../src/middleware/auth', () => ({
  authenticateToken: (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.headers.authorization === 'Bearer user') { req.user = { id: 1,role:'user',username:'engineer',email:'test@test' }; next(); }
    else res.status(401).json({error:{code:'UNAUTHORIZED'}});
  },
}));

describe('complete project copy and recoverable files (file SQLite)', () => {
  let database: Sequelize, directory: string, uploads: string, service: ProjectCopyService;
  const select = <T extends object = Record<string, unknown>>(sql: string) => database.query<T>(sql, { type: QueryTypes.SELECT });
  const target = { name: 'Независимая копия', code: 'COPY' };
  beforeEach(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'asuopt-project-copy-')); uploads=path.join(directory,'uploads');
    await fs.mkdir(path.join(uploads,'documents/5'), { recursive: true });
    await fs.writeFile(path.join(uploads,'documents/5/v1.pdf'),'PDF 24 4–20 первая версия');
    await fs.writeFile(path.join(uploads,'documents/5/v2.pdf'),'PDF 25 вторая версия');
    database = await projectFixture(path.join(directory,'test.sqlite')); await runVersionedMigrations(database);
    await database.query("INSERT INTO project_members VALUES(1,2,'editor')");
    service = new ProjectCopyService(database, uploads);
  });
  afterEach(async () => { await database.close(); await fs.rm(directory,{ recursive: true,force: true }); });
  it('copies complete data, parameters, assignments, settings and all document versions with independent IDs/files', async () => {
    await database.query("INSERT INTO device_references(posDesignation,deviceType,project_id,parentDeviceReferenceId) VALUES('CHILD','Датчик',1,101)");
    await database.query('INSERT INTO device_signal_overrides(deviceReferenceId,signalId) VALUES(101,12)');
    const result = await service.copy(1,target,2);
    expect(result).toMatchObject({ devices: 2, documents: 1, versions: 2 });
    const [project] = await select(`SELECT * FROM projects WHERE id=${result.projectId}`);
    expect(project).toMatchObject({ name: target.name,code:'COPY',settings:'{"units":"мА"}',created_by:2,status:'active' });
    const refs = await select<{ id: number; posDesignation: string; parentDeviceReferenceId: number|null }>(`SELECT * FROM device_references WHERE project_id=${result.projectId} ORDER BY id`);
    expect(refs[0].id).not.toBe(101); expect(refs[1].parentDeviceReferenceId).toBe(refs[0].id);
    expect(await select(`SELECT measureUnit FROM kips WHERE deviceReferenceId=${refs[0].id}`)).toEqual([{ measureUnit:'мА' }]);
    expect(await select(`SELECT deviceId,count,source FROM device_signals WHERE project_id=${result.projectId} ORDER BY signalId`)).toEqual([{ deviceId:null,count:3,source:'manual' },{ deviceId:null,count:2,source:'manual' }]);
    expect(await select(`SELECT signalId FROM device_signal_overrides WHERE deviceReferenceId=${refs[0].id}`)).toEqual([{ signalId:12 }]);
    expect(await select(`SELECT device_type,ai_count FROM device_type_signals WHERE project_id=${result.projectId}`)).toEqual([{device_type:'Датчик',ai_count:3}]);
    expect(await select(`SELECT controller,device_type,ai_count FROM signal_generation_profiles WHERE project_id=${result.projectId}`)).toEqual([{controller:'PLC',device_type:'Датчик',ai_count:3}]);
    expect(await select('SELECT COUNT(*) AS total FROM signal_generation_profiles WHERE project_id IS NULL')).toEqual([{total:1}]);
    const versions = await select<{ storage_path: string; version_number: number }>(`SELECT v.* FROM document_versions v JOIN documents d ON d.id=v.document_id WHERE d.project_id=${result.projectId} ORDER BY version_number`);
    for (const version of versions) {
      const destination = path.join(directory,version.storage_path), original=path.join(uploads,`documents/5/v${version.version_number}.pdf`);
      expect(await fileHash(destination)).toBe(await fileHash(original));
      expect((await fs.stat(destination)).ino).not.toBe((await fs.stat(original)).ino);
    }
    await fs.writeFile(path.join(directory,versions[0].storage_path),'Modified copy');
    expect(await fs.readFile(path.join(uploads,'documents/5/v1.pdf'),'utf8')).toContain('первая версия');
    expect(await select('SELECT COUNT(*) AS total FROM document_comparisons')).toEqual([{total:1}]);
    expect(await select('SELECT COUNT(*) AS total FROM devices')).toEqual([{total:1}]);
    expect(await select('PRAGMA foreign_key_check')).toEqual([]);
    expect(await select('SELECT state,result_project_id FROM storage_operations')).toEqual([{state:'committed',result_project_id:result.projectId}]);
  });
  it('copies the current engineering values to remapped devices for a fresh review', async () => {
    await database.query("ALTER TABLE kips ADD COLUMN scale TEXT");
    await database.query("UPDATE kips SET scale='0-20' WHERE deviceReferenceId=101");
    const parameters = new ProjectEngineeringParameters(database);
    const subject = { kind: 'kip', id: 101 } as const;
    const preview = await parameters.get(1, 1, subject);
    const initial = await parameters.confirm(1, 1, subject, {
      requestKey: randomUUID(), expectedRevision: 0, sourceToken: preview.sourceToken,
      decision: { method: 'manual_range', min: 4, max: 20, unit: 'mA', note: 'Паспорт' },
    });
    const result = await service.copy(1, target, 2);
    const [mapped] = await select<{ id: number }>(`SELECT id FROM device_references WHERE project_id=${result.projectId}`);
    const copied = await parameters.get(result.projectId, 2, { kind: 'kip', id: mapped.id });
    expect(copied).toMatchObject({ state: 'needs_review', record: { revision: 1, method: 'copied',
      actorId: 2, source: initial.source, value: initial.value, note: 'Паспорт' } });
    expect(copied.record?.id).not.toBe(initial.id);
    expect(await parameters.get(1, 1, subject)).toMatchObject({ state: 'confirmed', record: initial });
    expect(await select('PRAGMA foreign_key_check')).toEqual([]);
  });
  it('uses the same complete mechanism for template projects and permits copying an archived source', async () => {
    await expect(service.copy(1,target,1,true)).rejects.toMatchObject({ code:'PROJECT_NOT_TEMPLATE' });
    await database.query("UPDATE projects SET status='template' WHERE id=1");
    expect(await service.copy(1,target,1,true)).toMatchObject({devices:1,documents:1,versions:2});
    await database.query("UPDATE projects SET status='archived' WHERE id=1");
    expect(await service.copy(1,{...target,code:'ARCHIVE_COPY'},1)).toMatchObject({devices:1,documents:1,versions:2});
  });
  it('remaps control loop references and requirements to the copy without reusing reviews', async () => {
    const instances = new SignalInstances(database);
    const input = { deviceId: 101, signalId: 11, count: 1, nature: 'physical' as const };
    const preview = await instances.preview(1, input);
    const { instanceIds: [signalId] } = await instances.detail(1, { ...input, previewToken: preview.previewToken, requestKey: randomUUID() }, 1);
    const loops = new ProjectControlLoops(database);
    const first = await loops.create(1, 1, { code: '101А', requestKey: randomUUID(), content: {
      name: 'Контур в копии', deviceIds: [101], signalIds: [signalId], source: { title: 'Источник', revision: '001', documentVersionId: 7 },
      rules: [{ id: randomUUID(), kind: 'setpoint', name: 'Давление', mode: null, delayMs: 0, reset: null,
        condition: { kind: 'threshold', operator: 'eq', value: 1, unit: 'bar', signalId }, action: null }],
    } });
    const saved = await loops.save(1, 1, first.loopId, {
      requestKey: randomUUID(), expectedVersion: 1, content: { ...first.content, name: 'Уточнённый контур' },
    });
    const result = await service.copy(1, target, 2);
    const { items, total } = await loops.list(result.projectId, 2, { q: '', limit: 25, offset: 0 });
    expect(total).toBe(1);
    const copy = await loops.get(result.projectId, 2, items[0].id);
    expect(copy).toMatchObject({ review: null, revision: { code: '101А', version: 1, content: { name: saved.content.name } } });
    expect(copy.revision.loopId).not.toBe(first.loopId);
    expect(copy.revision.content.deviceIds[0]).not.toBe(101);
    expect(copy.revision.content.signalIds[0]).not.toBe(signalId);
    expect(copy.revision.content.rules[0].condition.signalId).toBe(copy.revision.content.signalIds[0]);
    expect(copy.revision.content.rules[0].id).not.toBe(first.content.rules[0].id);
    expect(copy.revision.content.source.documentVersionId).not.toBe(7);
    expect(copy.revision.references.source).toMatchObject({ number: 1, label: 'Чертёж' });
    expect((await loops.get(1, 1, first.loopId)).revision).toEqual(saved);
    expect(await select('PRAGMA foreign_key_check')).toEqual([]);
  });
  it('rolls back rows and removes newly copied files when the second document-version insert fails', async () => {
    await database.query("CREATE TRIGGER reject_copy_second BEFORE INSERT ON document_versions WHEN NEW.document_id<>5 AND NEW.version_number=2 BEGIN SELECT RAISE(ABORT,'copy failure'); END");
    await expect(service.copy(1,target,1)).rejects.toThrow();
    expect(await select("SELECT id FROM projects WHERE code='COPY'")).toEqual([]);
    expect(await select('SELECT COUNT(*) AS total FROM device_references')).toEqual([{total:1}]);
    expect(await fs.readdir(path.join(uploads,'copies'))).toEqual([]);
    expect(await select('SELECT state FROM storage_operations')).toEqual([{state:'discarded'}]);
    expect(await fs.readFile(path.join(uploads,'documents/5/v1.pdf'),'utf8')).toContain('первая версия');
  });
  it.each(['missing','outside','symlink','size'])('rejects %s source documents without partial data', async (mode) => {
    if (mode==='missing') await fs.rm(path.join(uploads,'documents/5/v2.pdf'));
    if (mode==='outside') await database.query("UPDATE document_versions SET storage_path='uploads/../outside.pdf' WHERE id=9");
    if (mode==='symlink') { await fs.rm(path.join(uploads,'documents/5/v2.pdf')); await fs.symlink(path.join(uploads,'documents/5/v1.pdf'),path.join(uploads,'documents/5/v2.pdf')); }
    if (mode==='size') await database.query('UPDATE document_versions SET file_size=1 WHERE id=9');
    await expect(service.copy(1,target,1)).rejects.toMatchObject({statusCode:409});
    expect(await select("SELECT id FROM projects WHERE code='COPY'")).toEqual([]);
    expect(await fs.readdir(path.join(uploads,'copies'))).toEqual([]);
  });
  it('recovers uncommitted staging after a restart and retains committed copied files', async () => {
    const completed=await service.copy(1,target,1);
    const id=randomUUID(),relative=`copies/${id}`;
    await fs.mkdir(path.join(uploads,relative)); await fs.writeFile(path.join(uploads,relative,'partial.pdf'),'partial');
    await database.query("INSERT INTO storage_operations(id,kind,state,relative_path,created_at,updated_at) VALUES(:id,'project_copy','staged',:relative,'original','original')",{replacements:{id,relative}});
    await new ProjectCopyService(database,uploads).recover();
    await expect(fs.stat(path.join(uploads,relative))).rejects.toMatchObject({code:'ENOENT'});
    expect(await select(`SELECT state FROM storage_operations WHERE id='${completed.operationId}'`)).toEqual([{state:'committed'}]);
    expect(await fs.readdir(path.join(uploads,`copies/${completed.operationId}`))).toHaveLength(1);
  });
  it('copies through authenticated v2 and legacy APIs, validates fields and applies templates through the same service', async () => {
    const app = express(); app.use(express.json()); app.use(attachRequestContext);
    app.use('/api/v2/projects', createProjectV2Router(database, uploads));
    app.post('/api/projects', authenticateToken, templateCreationHandler(database,uploads));
    app.post('/api/projects/:id/copy', authenticateToken, projectCopyHandler(database,uploads,true)); app.use(errorHandler);
    await request(app).post('/api/v2/projects/1/copy').send(target).expect(401);
    const invalid = await request(app).post('/api/v2/projects/1/copy').set('Authorization','Bearer user').send({...target,code:''}).expect(400);
    expect(invalid.body.error).toMatchObject({code:'VALIDATION_ERROR',requestId:expect.any(String),fieldErrors:{code:expect.any(Array)}});
    const copied = await request(app).post('/api/v2/projects/1/copy').set('Authorization','Bearer user').send({...target,code:'copy'}).expect(201);
    expect(copied.body).toMatchObject({devices:1,documents:1,versions:2,project:{code:'COPY',deviceCount:1}});
    await request(app).post('/api/v2/projects/1/copy').set('Authorization','Bearer user').send(target).expect(409);
    const legacy = await request(app).post('/api/projects/1/copy').set('Authorization','Bearer user').send({...target,code:'legacy'}).expect(201);
    expect(legacy.body).toMatchObject({id:expect.any(Number),code:'LEGACY',copyInfo:{devices:1,documents:1,versions:2}});
    await database.query("UPDATE projects SET status='template' WHERE id=1");
    expect((await request(app).post('/api/v2/projects/from-template/1').set('Authorization','Bearer user').send({...target,code:'template'}).expect(201)).body.versions).toBe(2);
    expect((await request(app).post('/api/projects').set('Authorization','Bearer user').send({...target,code:'template2',templateId:1}).expect(201)).body.copyInfo.versions).toBe(2);
  });
  it('stops migration on duplicate version numbers and preserves the original schema and data', async () => {
    await database.close(); database=await projectFixture(path.join(directory,'duplicates.sqlite'));
    await database.query('UPDATE document_versions SET version_number=1 WHERE id=9');
    const before=await select('SELECT name,sql FROM sqlite_master ORDER BY name');
    await expect(runVersionedMigrations(database)).rejects.toMatchObject({issues:[{code:'INVALID_DOCUMENT_VERSION_NUMBERS'}]});
    expect(await select('SELECT name,sql FROM sqlite_master ORDER BY name')).toEqual(before);
    expect(await select('SELECT version_number FROM document_versions ORDER BY id')).toEqual([{version_number:1},{version_number:1}]);
  });
});
