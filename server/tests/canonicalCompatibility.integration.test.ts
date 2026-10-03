import fs from 'fs';
import os from 'os';
import path from 'path';
import express from 'express';
import request from 'supertest';
import { QueryTypes, Sequelize } from 'sequelize';
import { createProjectV2Router } from '../src/routes/projectV2Routes';
import { createSignalV2Router } from '../src/routes/signalV2Routes';
import { createCanonicalCompatibility } from '../src/routes/canonicalCompatibility';
import { runVersionedMigrations } from '../src/migrations/runner';
import { legacyFixture } from './fixtures/legacyDevices';
import { attachRequestContext } from '../src/middleware/requestContext';
import { errorHandler } from '../src/middleware/errorHandler';
import { authenticateToken } from '../src/middleware/auth';

jest.mock('../src/middleware/auth', () => ({
  authenticateToken: (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const role = req.headers.authorization?.replace('Bearer ', '');
    if (role === 'user' || role === 'admin') { req.user = { id: 1, role, username: 'test', email: 'test@test' }; next(); }
    else res.status(401).json({ error: { code: 'UNAUTHORIZED' } });
  },
  requireAdmin: (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.user?.role === 'admin') next(); else res.status(403).json({ error: { code: 'FORBIDDEN' } });
  },
}));

const appFor = (database: Sequelize, fallback = jest.fn()) => {
  const app = express(); app.use(express.json()); app.use(attachRequestContext);
  for (const [url, family] of [['device-references','references'],['devices','devices'],['kip','kip'],['zra','zra'],['signals','signals']] as const) {
    app.use(`/api/${url}`, authenticateToken, createCanonicalCompatibility(database, family), (_req, res) => { fallback(); res.json({ legacy: true }); });
  }
  app.use('/api/v2/projects', createProjectV2Router(database)); app.use('/api/v2/signals', createSignalV2Router(database));
  app.use(errorHandler); return app;
};

describe('legacy route adapters on the canonical schema (file SQLite)', () => {
  let database: Sequelize, app: express.Application, directory: string;
  beforeEach(async () => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'asuopt-adapters-'));
    database = await legacyFixture(path.join(directory, 'test.sqlite'));
    for (const name of ['description','connectionType','voltage','createdAt','updatedAt']) await database.query(`ALTER TABLE signals ADD COLUMN ${name} TEXT`);
    await runVersionedMigrations(database); app = appFor(database);
  });
  afterEach(async () => { await database.close(); fs.rmSync(directory, { recursive: true }); });
  const get = (url: string) => request(app).get(`/api/${url}`).set('Authorization', 'Bearer user');
  const post = (url: string, body: object, role = 'user') => request(app).post(`/api/${url}`).set('Authorization', `Bearer ${role}`).send(body);
  const put = (url: string, body: object, role = 'user') => request(app).put(`/api/${url}`).set('Authorization', `Bearer ${role}`).send(body);
  const remove = (url: string, body: object = {}, role = 'user') => request(app).delete(`/api/${url}`).set('Authorization', `Bearer ${role}`).send(body);
  const select = (sql: string) => database.query(sql, { type: QueryTypes.SELECT });
  const stamp = async () => (await get('device-references/101?projectId=1').expect(200)).body.reference.updatedAt;
  const create = (designation: string, project = 1) => post('device-references', { reference: { projectId: project, posDesignation: designation, deviceType: 'Датчик' }, dataType: 'kip', kip: { measureUnit: 'бар' } });

  it('requires authentication and an explicit, consistent project even on historical URLs', async () => {
    await request(app).get('/api/device-references?projectId=1').expect(401);
    expect((await get('device-references').expect(400)).body.error).toMatchObject({ code: 'PROJECT_REQUIRED', requestId: expect.any(String) });
    await get('kip/5').expect(400); await get('signals/device/101').expect(400); await get('signals/summary').expect(400);
    await put('device-references/101?projectId=1', { projectId: 2, expectedUpdatedAt: await stamp(), description: 'wrong' }).expect(400);
    await get('device-references?projectId=1&projectId=2').expect(400);
  });
  it('retains reference IDs and never mistakes a retired Device ID for a canonical ID', async () => {
    const response = await get('devices/101?projectId=1').expect(200);
    expect(response.body).toMatchObject({ id: 101, deviceDesignation: '0001', projectId: 1, equipmentCode: 'E1' });
    await get('devices/7?projectId=1').expect(404); await get('signals/device/7?projectId=1').expect(404);
    await post('signals/assign', { projectId: 1, deviceId: 7, signalId: 11, count: 7 }).expect(404);
    expect((await get('signals/device/101?projectId=1').expect(200)).body[0]).toMatchObject({ deviceId: 101, deviceReferenceId: 101, signalId: 11, count: 3, signal: { type: 'AI' } });
  });
  it('isolates identical designations in two projects across reads, updates, by-ids, search and assignments', async () => {
    const second = (await create('0001', 2).expect(201)).body.reference;
    expect((await get('device-references?projectId=2&limit=50').expect(200)).body).toMatchObject({ total: 1, items: [{ id: second.id, posDesignation: '0001' }] });
    await get('device-references/101?projectId=2').expect(404);
    await post('device-references/by-ids', { projectId: 2, ids: [101, second.id] }).expect(404);
    await put('device-references/101', { projectId: 2, expectedUpdatedAt: await stamp(), description: 'foreign' }).expect(404);
    await post('signals/assign', { projectId: 2, deviceId: 101, signalId: 11, count: 99 }).expect(404);
    expect((await get('device-references/search?projectId=2&q=0001').expect(200)).body.map((row: {id: number}) => row.id)).toEqual([second.id]);
    expect((await get('device-references/101?projectId=1').expect(200)).body.reference.description).toBe('Кириллица');
  });
  it('creates common/special data atomically and preserves leading zeros, without new legacy rows', async () => {
    const response = await create('00000002').expect(201);
    expect(response.body).toMatchObject({ reference: { posDesignation: '00000002', dataCategory: 'kip' }, kip: { measureUnit: 'бар' }, dataType: 'kip' });
    await create('00000002').expect(409);
    const device = await post('devices', { projectId: 1, deviceDesignation: '00000003', deviceType: 'Термометр' }).expect(201);
    expect(device.body).toMatchObject({ deviceDesignation: '00000003', posDesignation: '00000003', dataCategory: 'unknown' });
    expect(await select('SELECT COUNT(*) AS total FROM devices')).toEqual([{ total: 1 }]);
    await database.query("CREATE TRIGGER reject_parameters BEFORE INSERT ON kips WHEN NEW.measureUnit='бар' BEGIN SELECT RAISE(ABORT,'fail special insert'); END");
    await create('FAILED').expect(500);
    expect(await select("SELECT id FROM device_references WHERE posDesignation='FAILED'")).toEqual([]);
  });
  it('requires a version for writes and rejects stale clients and identity/parameter tampering', async () => {
    await put('device-references/101', { projectId: 1, description: 'missing version' }).expect(400);
    const expectedUpdatedAt = await stamp();
    await put('device-references/101', { projectId: 1, expectedUpdatedAt, description: 'updated', kip: { measureUnit: 'кПа' } }).expect(200);
    expect((await put('device-references/101', { projectId: 1, expectedUpdatedAt, description: 'stale' }).expect(409)).body.error.code).toBe('DEVICE_CHANGED');
    await put('kip/5', { projectId: 1, expectedUpdatedAt: await stamp(), deviceReferenceId: 999, measureUnit: 'bad' }).expect(400);
    await put('device-references/101', { projectId: 1, expectedUpdatedAt: await stamp(), id: 999 }).expect(400);
  });
  it('updates KIP/ZRA by their parameter ID only after checking the owning project', async () => {
    await get('kip/5?projectId=2').expect(404);
    await put('kip/5', { projectId: 2, expectedUpdatedAt: await stamp(), measureUnit: 'foreign' }).expect(404);
    const response = await put('kip/5', { projectId: 1, expectedUpdatedAt: await stamp(), measureUnit: 'Па' }).expect(200);
    expect(response.body.kip).toMatchObject({ id: 5, deviceReferenceId: 101, measureUnit: 'Па' });
    expect((await get('kip?projectId=2').expect(200)).body).toEqual([]);
  });
  it('requires batch preview for ordinary users, checks its snapshot and rolls back mixed-project selection', async () => {
    const body = { projectId: 1, ids: [101], updates: { systemCode: '001', description: null }, kipUpdates: { measureUnit: 'Па' } };
    expect((await put('device-references/batch', body).expect(409)).body.error.code).toBe('BATCH_PREVIEW_REQUIRED');
    const preview = (await post('device-references/batch/preview', body).expect(200)).body;
    expect(preview.items[0].after.device).toMatchObject({ systemCode: '001', description: null });
    await put('device-references/batch', { ...body, previewToken: preview.previewToken }).expect(200);
    await put('device-references/batch', { ...body, previewToken: preview.previewToken }).expect(409);
    const second = (await create('0001', 2).expect(201)).body.reference.id;
    await post('device-references/batch/preview', { ...body, ids: [101, second] }).expect(404);
    expect((await get('device-references/101?projectId=1').expect(200)).body.reference.systemCode).toBe('001');
  });
  it('computes catalog, filtered project catalog, summary and card from explicit assignments', async () => {
    const fresh = (await create('0002', 2).expect(201)).body.reference.id;
    await post('signals/assign', { projectId: 2, deviceId: fresh, signalId: 11, count: 9 }).expect(200);
    expect((await get('signals?projectId=1&filterByProject=true&limit=1&sort=totalCount&order=DESC').expect(200)).body).toMatchObject({ total: 2, items: [{ id: 11, totalCount: 3 }] });
    expect((await get('signals?projectId=2&filterByProject=true').expect(200)).body).toMatchObject([{ id: 11, totalCount: 9 }]);
    expect((await get('signals?projectId=2').expect(200)).body.find((row: {id: number}) => row.id === 12).totalCount).toBe(0);
    expect((await get('signals').expect(200)).body.find((row: {id: number}) => row.id === 11).totalCount).toBe(12);
    expect((await get('signals/summary?projectId=1').expect(200)).body).toContainEqual({ type: 'AI', totalCount: 3 });
    await get('signals?filterByProject=true').expect(400); await get('signals?projectId=999').expect(404);
    await remove(`signals/device/${fresh}/signal/11?projectId=2`).expect(200);
    expect((await get('signals?projectId=2&filterByProject=true').expect(200)).body).toEqual([]);
    expect(await select('PRAGMA foreign_key_check')).toEqual([]);
  });
  it('restricts catalog editing to admins, protects assigned signals and rejects client-provided totals', async () => {
    await post('signals', { name: 'New', type: 'DO' }).expect(403);
    await put('signals/11', { name: 'x' }).expect(403); await remove('signals/11').expect(403);
    await post('signals', { name: 'New', type: 'DO', totalCount: 999 }, 'admin').expect(400);
    expect((await remove('signals/11', {}, 'admin').expect(409)).body.error.code).toBe('SIGNAL_IN_USE');
    const signal = (await post('signals', { name: 'Новый', type: 'DO', category: 'Кириллица' }, 'admin').expect(201)).body;
    await put(`signals/${signal.id}`, { description: 'Описание' }, 'admin').expect(200);
    expect((await get('signals?q=Кириллица').expect(200)).body[0]).toMatchObject({ name: 'Новый', totalCount: 0 });
    await remove(`signals/${signal.id}`, {}, 'admin').expect(200);
  });
  it('makes archive data read-only and prevents fallthrough to destructive global legacy handlers', async () => {
    const fallback = jest.fn(); app = appFor(database, fallback);
    await database.query("UPDATE projects SET status='archived' WHERE id=1");
    await get('device-references/101?projectId=1').expect(200);
    await create('ARCHIVED').expect(409);
    await put('kip/5', { projectId: 1, expectedUpdatedAt: await stamp(), measureUnit: 'bar' }).expect(409);
    await post('signals/assign', { projectId: 1, deviceId: 101, signalId: 11, count: 100 }).expect(409);
    await remove('device-references/101?projectId=1', { expectedUpdatedAt: await stamp() }).expect(409);
    await remove('device-references/clear?projectId=1', {}, 'admin').expect(410);
    await remove('signals/clear', {}, 'admin').expect(410);
    expect(fallback).not.toHaveBeenCalled();
  });
  it('deletes canonical dependants without deleting historical Device rows', async () => {
    await remove('device-references/101?projectId=2', { expectedUpdatedAt: await stamp() }).expect(404);
    await remove('devices/101?projectId=1', { expectedUpdatedAt: await stamp() }).expect(200);
    expect(await select('SELECT COUNT(*) AS total FROM devices')).toEqual([{ total: 1 }]);
    expect(await select('SELECT * FROM device_signals')).toEqual([]);
    expect(await select('PRAGMA foreign_key_check')).toEqual([]);
  });
  it('exposes paginated v2 global catalog and project assignments with identical counts', async () => {
    expect((await get('v2/signals?limit=1&sort=totalCount&order=DESC').expect(200)).body).toMatchObject({ total: 2, limit: 1, offset: 0, items: [{ id: 11, totalCount: 3 }] });
    expect((await get('v2/projects/1/signals?limit=10').expect(200)).body.total).toBe(2);
    expect((await get('v2/projects/2/signals').expect(200)).body.total).toBe(0);
    expect((await get('v2/projects/2/signals?assignedOnly=false').expect(200)).body.items).toMatchObject([{ totalCount: 0 },{ totalCount: 0 }]);
    await get('v2/projects/999/signals').expect(404); await get('v2/signals?projectId=1').expect(400);
    await post('v2/signals', { name: 'Новое', type: 'AO' }).expect(403);
    const created = (await post('v2/signals', { name: 'Новое', type: 'AO' }, 'admin').expect(201)).body;
    expect((await put(`v2/signals/${created.id}`, { name: 'Изменено' }, 'admin').expect(200)).body).toMatchObject({ name: 'Изменено', totalCount: 0 });
    await remove(`v2/signals/${created.id}`, {}, 'admin').expect(204);
    expect((await put('v2/signals/11', { name: 'Измерение' }, 'admin').expect(200)).body.totalCount).toBe(3);
  });
  it('keeps legacy search aliases and canonical children scoped to the project', async () => {
    const child = (await post('devices', { projectId: 1, deviceDesignation: '0002', deviceType: 'Датчик', parentId: 101 }).expect(201)).body.id;
    expect((await get('devices/101/children?projectId=1').expect(200)).body).toMatchObject([{ id: child, parentId: 101 }]);
    await get('devices/101/children?projectId=2').expect(404);
    expect((await get('device-references/search?projectId=1&query=0001').expect(200)).body).toMatchObject([{ id: 101 }]);
    expect((await get('devices/search?projectId=1&query=0002').expect(200)).body).toMatchObject({ devices: [{ id: child }], pagination: { total: 1 } });
    expect((await get('kip/5?projectId=1').expect(200)).body.deviceReference).toMatchObject({ id: 101, projectId: 1 });
  });
  it('allows old handlers only on the unmigrated schema; schema 006 alone fails closed', async () => {
    const fallback = jest.fn(); app = appFor(database, fallback);
    await database.query('DELETE FROM schema_migrations WHERE version=7');
    expect((await get('device-references?projectId=1').expect(503)).body.error.code).toBe('MIGRATION_REQUIRED');
    expect(fallback).not.toHaveBeenCalled();
    await database.query('DROP TABLE schema_migrations');
    expect((await get('device-references?projectId=1').expect(503)).body.error.code).toBe('MIGRATION_STATE_INVALID');
    expect(fallback).not.toHaveBeenCalled();
    const original = await legacyFixture(path.join(directory, 'unmigrated.sqlite'));
    try { app = appFor(original, fallback); expect((await get('device-references?projectId=1').expect(200)).body).toEqual({ legacy: true }); expect(fallback).toHaveBeenCalledTimes(1); }
    finally { await original.close(); }
  });
});
