import fs from 'fs';
import os from 'os';
import path from 'path';
import express from 'express';
import request from 'supertest';
import { QueryTypes, Sequelize } from 'sequelize';
import { createProjectV2Router } from '../src/routes/projectV2Routes';
import { projectMetadataCompatibility } from '../src/routes/projectMetadataCompatibility';
import { authenticateToken } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/errorHandler';
import { attachRequestContext } from '../src/middleware/requestContext';
import { runVersionedMigrations } from '../src/migrations/runner';
import { projectFixture } from './fixtures/projects';

jest.mock('../src/middleware/auth', () => ({ authenticateToken: (req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (req.headers.authorization === 'Bearer user') { req.user = { id: 1, role: 'user', username: 'engineer', email: 'engineer@test' }; next(); }
  else res.status(401).json({ error: { code: 'UNAUTHORIZED' } });
} }));
describe('project metadata and lifecycle, file SQLite', () => {
  let database: Sequelize, directory: string, app: express.Application;
  const get = (url: string) => request(app).get(`/api/v2/projects${url}`).set('Authorization','Bearer user');
  const post = (body: object) => request(app).post('/api/v2/projects').set('Authorization','Bearer user').send(body);
  const put = (id: number, body: object) => request(app).put(`/api/v2/projects/${id}`).set('Authorization','Bearer user').send(body);
  const select = (sql: string) => database.query(sql, { type: QueryTypes.SELECT });
  beforeEach(async () => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(),'asuopt-project-metadata-')); database = await projectFixture(path.join(directory,'test.sqlite')); await runVersionedMigrations(database);
    app = express(); app.use(express.json(),attachRequestContext); app.use('/api/v2/projects',createProjectV2Router(database,path.join(directory,'uploads')));
    app.use('/api/projects',authenticateToken,projectMetadataCompatibility(database)); app.use(errorHandler);
  });
  afterEach(async () => { await database.close(); fs.rmSync(directory,{recursive:true,force:true}); });
  it('provides paged stable project lists with scoped counts and literal wildcard search', async () => {
    expect((await get('?limit=1&sort=code&order=ASC').expect(200)).body).toMatchObject({ total: 2, limit: 1, offset: 0, items: [{ id: 1, deviceCount: 1, documentCount: 1 }] });
    expect((await get('/2').expect(200)).body).toMatchObject({ deviceCount: 0, documentCount: 1, code: 'P2' });
    await post({name:'100%_! проект',code:'SEARCH'}).expect(201);
    expect((await get(`?q=${encodeURIComponent('%_!')}`).expect(200)).body.total).toBe(1);
    await get('?sort=description').expect(400); await get('/0').expect(400); await get('/999').expect(404);
    await request(app).get('/api/v2/projects').expect(401);
  });
  it('validates settings/fields, normalizes code, and handles case-insensitive duplicate codes atomically', async () => {
    const created = (await post({name:'  Новый  ',code:' new ',settings:{units:'мА',nested:{zero:'0001',array:[1,true,null]}},description:'Кириллица'}).expect(201)).body;
    expect(created).toMatchObject({name:'Новый',code:'NEW',createdBy:1,status:'active',deviceCount:0,documentCount:0});
    expect(JSON.parse(created.settings)).toEqual({units:'мА',nested:{zero:'0001',array:[1,true,null]}});
    expect((await post({name:'Дубликат',code:'New'}).expect(409)).body.error).toMatchObject({code:'PROJECT_CODE_DUPLICATE',fieldErrors:{code:['Код должен быть уникальным']},requestId:expect.any(String)});
    await database.query("UPDATE projects SET code=' проект ' WHERE id=2");
    await post({name:'Дубликат',code:'ПРОЕКТ'}).expect(409);
    for (const settings of [[],1,'bad']) await post({name:'Invalid',code:'INVALID',settings}).expect(400);
    await post({name:'Invalid',code:'INVALID',id:999}).expect(400);
    expect(await select("SELECT COUNT(*) AS total FROM projects WHERE code='INVALID'")).toEqual([{total:0}]);
  });
  it('preserves unknown settings on other edits and prevents concurrent lost updates', async () => {
    const current = (await get('/1').expect(200)).body;
    const responses = await Promise.all([put(1,{name:'A',expectedUpdatedAt:current.updatedAt}),put(1,{name:'B',expectedUpdatedAt:current.updatedAt})]);
    expect(responses.map((item)=>item.status).sort()).toEqual([200,409]);
    expect(responses.find((item)=>item.status===409)!.body.error.code).toBe('PROJECT_CHANGED');
    const fresh = (await get('/1').expect(200)).body; expect(fresh.settings).toBe(current.settings);
    await put(1,{expectedUpdatedAt:fresh.updatedAt,settings:null}).expect(200); expect((await get('/1').expect(200)).body.settings).toBeNull();
    await put(1,{description:'no version'}).expect(400);
  });
  it('keeps archives readable, rejects edits, restores editing and protects DEFAULT lifecycle/code', async () => {
    const current = (await get('/1').expect(200)).body;
    const archived = (await put(1,{expectedUpdatedAt:current.updatedAt,status:'archived'}).expect(200)).body;
    await get('/1/devices').expect(200); expect((await get('?status=archived').expect(200)).body.total).toBe(1);
    expect((await put(1,{expectedUpdatedAt:archived.updatedAt,name:'X'}).expect(409)).body.error.code).toBe('PROJECT_ARCHIVED');
    const restored = (await put(1,{expectedUpdatedAt:archived.updatedAt,status:'active'}).expect(200)).body;
    const original = (await put(1,{expectedUpdatedAt:restored.updatedAt,code:'DEFAULT'}).expect(200)).body;
    for (const change of [{status:'archived'},{status:'template'},{code:'OTHER'}]) expect((await put(1,{expectedUpdatedAt:original.updatedAt,...change}).expect(409)).body.error.code).toBe('DEFAULT_PROJECT_PROTECTED');
    expect(await select('SELECT COUNT(*) AS total FROM device_references')).toEqual([{total:1}]);
  });
  it('rolls back metadata on storage failure and adapts legacy reads/writes to the same version guard', async () => {
    const current = (await get('/1').expect(200)).body;
    await database.query("CREATE TRIGGER reject_project BEFORE UPDATE ON projects WHEN NEW.name='fail' BEGIN SELECT RAISE(ABORT,'failure'); END");
    await put(1,{expectedUpdatedAt:current.updatedAt,name:'fail',settings:{changed:true}}).expect(500);
    expect((await get('/1').expect(200)).body).toEqual(current);
    expect((await request(app).get('/api/projects').set('Authorization','Bearer user').expect(200)).body).toHaveLength(2);
    const update = (await request(app).put('/api/projects/1').set('Authorization','Bearer user').send({expectedUpdatedAt:current.updatedAt,description:'legacy'}).expect(200)).body;
    expect((await put(1,{expectedUpdatedAt:current.updatedAt,description:'stale'}).expect(409)).body.error.code).toBe('PROJECT_CHANGED');
    await request(app).delete('/api/projects/1').set('Authorization','Bearer user').send({expectedUpdatedAt:update.updatedAt}).expect(200);
    expect((await get('/1').expect(200)).body.status).toBe('archived');
  });
});
