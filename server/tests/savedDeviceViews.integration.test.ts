import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { QueryTypes, Sequelize } from 'sequelize';
import { engineeringFixture } from './fixtures/engineering';
import { createProjectV2Router } from '../src/routes/projectV2Routes';
import { errorHandler, notFoundHandler } from '../src/middleware/errorHandler';
import { attachRequestContext } from '../src/middleware/requestContext';

jest.mock('../src/middleware/auth', () => ({
  ...jest.requireActual('../src/middleware/auth'),
  authenticateToken: (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const id = Number(req.get('Authorization'));
    if (!id) { res.sendStatus(401); return; }
    req.user = { id, username: 'fixture', email: 'fixture@example.test', role: 'user' };
    next();
  },
}));

describe('saved device views', () => {
  let db: Sequelize, root: string, app: express.Application;
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'asuopt-saved-device-views-'));
    db = await engineeringFixture(path.join(root, 'data.sqlite'));
    await db.query("INSERT INTO users VALUES(3,'reader','reader@test','synthetic','user',1,'original','original'),(4,'colleague','colleague@test','synthetic','user',1,'original','original')");
    await db.query("INSERT INTO project_members VALUES(1,2,'editor'),(1,3,'reader'),(1,4,'editor'),(2,2,'editor')");
    await fs.mkdir(path.join(root, 'uploads/documents/5'), { recursive: true });
    await fs.writeFile(path.join(root, 'uploads/documents/5/v1.pdf'), 'first');
    await fs.writeFile(path.join(root, 'uploads/documents/5/v2.pdf'), 'second');
    app = express();
    app.use(express.json(), attachRequestContext);
    app.use('/projects', createProjectV2Router(db, path.join(root, 'uploads')));
    app.use(notFoundHandler, errorHandler);
  });
  afterEach(async () => { await db.close(); await fs.rm(root, { recursive: true, force: true }); });

  const configuration = { filter: {
    q: '000', dataCategory: 'kip', noSystem: false, hasDocuments: false, hasSignals: true,
    conditions: [{ field: 'kip.article', operator: 'equals', value: '0012' }],
    facet: { field: 'area', value: 'Участок 2' },
  }, sort: 'updatedAt', order: 'DESC', pageSize: 50, columns: ['posDesignation', 'systemCode', 'kip.article'] };
  const create = (scope = 'personal', name = 'КИП линии') => ({ requestKey: randomUUID(), scope, name, configuration });
  const url = (project: number, id = '') => '/projects/' + project + '/device-views' + (id ? '/' + id : '');
  const get = (project = 1, actor = 1, query = '') => request(app).get(url(project) + query).set('Authorization', String(actor));
  const post = (body: object, actor = 1, project = 1) => request(app).post(url(project)).set('Authorization', String(actor)).send(body);
  const rename = (id: string, body: object, actor = 1, project = 1) => request(app).put(url(project, id)).set('Authorization', String(actor)).send(body);
  const remove = (id: string, version: number, actor = 1) => request(app).delete(url(1, id)).query({ expectedVersion: version }).set('Authorization', String(actor));

  it('persists typed filters, separates scopes, paginates, and repeats a create exactly once', async () => {
    const input = create();
    const saved = (await post(input).expect(201)).body;
    expect(saved).toMatchObject({ name: input.name, scope: 'personal', version: 1, configuration, canManage: true });
    await post(input).expect(201, saved);
    await post({ ...input, name: 'Другое имя' }).expect(409);
    await post(create('personal', 'кип линии')).expect(409);
    await post(create(), 2).expect(201);
    const shared = (await post(create('shared'), 2).expect(201)).body;
    expect((await get(1, 1, '?limit=1').expect(200)).body).toMatchObject({ limit: 1, offset: 0, total: 2, items: [saved] });
    expect((await get(1, 4).expect(200)).body.items).toEqual([{ ...shared, canManage: false }]);
    expect((await get(1, 3).expect(200)).header['cache-control']).toBe('private, no-store');
    await rename(saved.id, { name: 'Чужое', expectedVersion: 1 }, 2).expect(404);
    await rename(shared.id, { name: 'Чужой проект', expectedVersion: 1 }, 2, 2).expect(404);
    expect((await get(2, 2).expect(200)).body.items).toEqual([]);
    await get(2, 3).expect(404);
    await rename(saved.id, { name: 'Смена работ', expectedVersion: 1 }).expect(200);
    await post(input).expect(201, saved);
    expect((await get().expect(200)).body.total).toBe(2);
  });

  it('allows reader personal settings, restricts shared edits, and protects archived projects', async () => {
    await post(create('shared'), 3).expect(403);
    const personal = (await post(create(), 3).expect(201)).body;
    const shared = (await post(create('shared'), 2).expect(201)).body;
    await rename(shared.id, { name: 'Новая', expectedVersion: 1 }, 4).expect(403);
    await rename(shared.id, { name: 'Новая', expectedVersion: 1 }, 3).expect(403);
    const renamed = (await rename(shared.id, { name: 'Новая', expectedVersion: 1 }).expect(200)).body;
    expect(renamed).toMatchObject({ name: 'Новая', version: 2, configuration });
    await rename(shared.id, { name: 'Устарело', expectedVersion: 1 }, 2).expect(409);
    await remove(shared.id, 1, 2).expect(409);
    await remove(personal.id, 1, 1).expect(404);
    await remove(personal.id, 1, 3).expect(204);
    await remove(shared.id, 2, 2).expect(204);
    const oldRequest = create();
    const removed = (await post(oldRequest, 3).expect(201)).body;
    await remove(removed.id, 1, 3).expect(204);
    await post(oldRequest, 3).expect(201, removed);
    expect((await get(1, 3).expect(200)).body.total).toBe(0);
    const archived = (await post(create(), 3).expect(201)).body;
    await db.query("UPDATE projects SET status='archived' WHERE id=1");
    expect((await get(1, 3).expect(200)).body.items).toEqual([{ ...archived, canManage: false }]);
    await post(create(), 3).expect(409);
    await rename(archived.id, { name: 'Архив', expectedVersion: 1 }, 3).expect(409);
    await remove(archived.id, 1, 3).expect(409);
  });

  it('rejects unsupported or conflicting filters and excludes saved views from a copy', async () => {
    const input = create('shared');
    await post({ ...input, configuration: { ...configuration, pageSize: 51 } }).expect(400);
    await post({ ...input, configuration: { ...configuration, columns: ['document.id'] } }).expect(400);
    await post({ ...input, configuration: { ...configuration, columns: ['kip.article'] } }).expect(400);
    await post({ ...input, configuration: { ...configuration, filter: { noSystem: true, systemCode: 'A' } } }).expect(400);
    await post(input).expect(201);
    await post(create()).expect(201);
    const copied = (await request(app).post('/projects/1/copy').set('Authorization', '1').send({ name: 'Копия', code: 'P1_COPY' }).expect(201)).body;
    expect((await get(copied.projectId).expect(200)).body.total).toBe(0);
    expect(await db.query('PRAGMA foreign_key_check', { type: QueryTypes.SELECT })).toEqual([]);
  });
});
