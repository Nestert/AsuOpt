import fs from 'fs';
import os from 'os';
import path from 'path';
import express from 'express';
import request from 'supertest';
import { QueryTypes, Sequelize } from 'sequelize';
import { createProjectV2Router } from '../src/routes/projectV2Routes';
import { errorHandler } from '../src/middleware/errorHandler';
import { attachRequestContext } from '../src/middleware/requestContext';
import { runVersionedMigrations } from '../src/migrations/runner';
import { canonicalDeviceIdentity } from '../src/migrations/006_canonical_device_identity';
import { legacyFixture } from './fixtures/legacyDevices';

jest.mock('../src/middleware/auth', () => ({
  authenticateToken: (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.headers.authorization === 'Bearer user') { req.user = { id: 1, role: 'user', username: 'engineer', email: 'engineer@test' }; next(); }
    else res.status(401).json({ error: { code: 'UNAUTHORIZED' } });
  },
}));
const appFor = (database: Sequelize) => {
  const app = express(); app.use(express.json()); app.use(attachRequestContext);
  app.use('/api/v2/projects', createProjectV2Router(database)); app.use(errorHandler); return app;
};

describe('transactional project v2 writes (file SQLite)', () => {
  let database: Sequelize, app: express.Application, directory: string;
  beforeEach(async () => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'asuopt-v2-write-'));
    database = await legacyFixture(path.join(directory, 'test.sqlite'));
    await database.query('ALTER TABLE kips ADD COLUMN connectionScheme TEXT');
    await runVersionedMigrations(database); app = appFor(database);
  });
  afterEach(async () => { await database.close(); fs.rmSync(directory, { recursive: true }); });
  const url = (path: string, project = 1) => `/api/v2/projects/${project}/${path}`;
  const get = (path: string, project = 1) => request(app).get(url(path, project)).set('Authorization', 'Bearer user');
  const post = (path: string, body: object, project = 1) => request(app).post(url(path, project)).set('Authorization', 'Bearer user').send(body);
  const put = (path: string, body: object, project = 1) => request(app).put(url(path, project)).set('Authorization', 'Bearer user').send(body);
  const remove = (path: string, body?: object, project = 1) => request(app).delete(url(path, project)).set('Authorization', 'Bearer user').send(body);
  const select = (sql: string) => database.query(sql, { type: QueryTypes.SELECT });
  const stamp = async (deviceId = 101) => (await get(`devices/${deviceId}`).expect(200)).body.device.updatedAt;
  const create = (designation: string, project = 1) => post('devices', { device: { posDesignation: designation, deviceType: 'Датчик', dataCategory: 'kip' }, kip: { measureUnit: 'мА' } }, project);

  it('creates common/special data with leading zeros and per-project uniqueness, retiring legacy inserts', async () => {
    const response = await create('0000002').expect(201);
    expect(response.body).toMatchObject({ device: { posDesignation: '0000002', projectId: 1, dataCategory: 'kip' }, kip: { measureUnit: 'мА' }, zra: null });
    await create('0000002').expect(409); await create('0000002', 2).expect(201);
    expect(await select('SELECT COUNT(*) AS total FROM devices')).toEqual([{ total: 1 }]);
    await expect(database.query("INSERT INTO devices(id,deviceDesignation,project_id) VALUES(9,'legacy',1)")).rejects.toMatchObject({ parent: { message: expect.stringContaining('Device is retired') } });
  });
  it('rolls back common fields and parameters on insert/update failure', async () => {
    await database.query("CREATE TRIGGER reject_kip_insert BEFORE INSERT ON kips WHEN NEW.measureUnit='fail' BEGIN SELECT RAISE(ABORT,'simulated insert failure'); END");
    await post('devices', { device: { posDesignation: 'FAILED', deviceType: 'Датчик', dataCategory: 'kip' }, kip: { measureUnit: 'fail' } }).expect(500);
    expect((await get('devices?q=FAILED').expect(200)).body.total).toBe(0);
    await database.query("CREATE TRIGGER reject_kip_update BEFORE UPDATE ON kips WHEN NEW.measureUnit='fail' BEGIN SELECT RAISE(ABORT,'simulated update failure'); END");
    const before = (await get('devices/101').expect(200)).body;
    await put('devices/101', { expectedUpdatedAt: before.device.updatedAt, device: { description: 'must rollback' }, kip: { measureUnit: 'fail' } }).expect(500);
    expect((await get('devices/101').expect(200)).body).toEqual(before);
  });
  it('rejects foreign-project writes, identity tampering and incompatible parameters', async () => {
    await put('devices/101', { expectedUpdatedAt: null, device: { description: 'foreign' } }, 2).expect(404);
    await remove('devices/101', { expectedUpdatedAt: null }, 2).expect(404);
    await put('devices/101/signals/11', { count: 99 }, 2).expect(404);
    await post('devices', { device: { posDesignation: 'X', deviceType: 'X', projectId: 2 } }).expect(400);
    await put('devices/101', { expectedUpdatedAt: null, device: {}, kip: { deviceReferenceId: 999 } }).expect(400);
    await post('devices', { device: { posDesignation: 'X', deviceType: 'X', dataCategory: 'unknown' }, kip: { measureUnit: 'мА' } }).expect(400);
    expect(await select("SELECT posDesignation FROM device_references WHERE posDesignation='X'")).toEqual([]);
  });
  it('prevents lost updates when two requests use the same version', async () => {
    const expectedUpdatedAt = await stamp();
    const responses = await Promise.all([put('devices/101', { expectedUpdatedAt, device: { description: 'First' } }), put('devices/101', { expectedUpdatedAt, device: { description: 'Second' } })]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
    expect(responses.find((response) => response.status === 409)!.body.error.code).toBe('DEVICE_CHANGED');
  });
  it('requires explicit clearing of populated parameters when changing category', async () => {
    const changes = { expectedUpdatedAt: await stamp(), device: { dataCategory: 'zra' }, zra: { medium: 'Вода' } };
    expect((await put('devices/101', changes).expect(409)).body.error.code).toBe('CATEGORY_PARAMETERS_PRESENT');
    expect((await put('devices/101', { ...changes, clearPreviousParameters: true }).expect(200)).body).toMatchObject({ device: { dataCategory: 'zra' }, kip: null, zra: { medium: 'Вода' } });
  });
  it('rejects foreign and cyclic parent links', async () => {
    const other = (await create('PARENT', 2).expect(201)).body.device.id;
    await put('devices/101', { expectedUpdatedAt: await stamp(), device: { parentDeviceReferenceId: other } }).expect(404);
    const child = (await post('devices', { device: { posDesignation: 'CHILD', deviceType: 'Датчик', parentDeviceReferenceId: 101 } }).expect(201)).body.device.id;
    expect((await put('devices/101', { expectedUpdatedAt: await stamp(), device: { parentDeviceReferenceId: child } }).expect(400)).body.error.code).toBe('DEVICE_PARENT_CYCLE');
  });
  it('previews keep/set/clear without writing, then applies both kinds of fields for an ordinary user', async () => {
    const second = (await create('SECOND').expect(201)).body.device.id;
    const body = { deviceIds: [101, second], changes: { device: { description: { operation: 'clear' }, systemCode: { operation: 'set', value: '001' }, deviceType: { operation: 'keep' } }, kip: { measureUnit: { operation: 'set', value: 'бар' } } } };
    const preview = (await post('devices/batch/preview', body).expect(200)).body;
    expect(preview.total).toBe(2); expect(preview.affected).toBe(2);
    expect(preview.items[0].after.device).toMatchObject({ description: null, systemCode: '001', deviceType: 'Датчик' });
    expect((await get('devices/101').expect(200)).body.device.description).toBe('Кириллица');
    expect((await post('devices/batch/apply', { ...body, previewToken: preview.previewToken }).expect(200)).body.updated).toBe(2);
    for (const id of [101, second]) expect((await get(`devices/${id}`).expect(200)).body).toMatchObject({ device: { description: null, systemCode: '001', deviceType: 'Датчик' }, kip: { measureUnit: 'бар' } });
  });
  it('rejects stale/tampered previews and rolls back failures halfway through a batch', async () => {
    const second = (await create('SECOND').expect(201)).body.device.id;
    const body = { deviceIds: [101, second], changes: { device: { description: { operation: 'set', value: 'batch' } } } };
    const preview = (await post('devices/batch/preview', body).expect(200)).body;
    await put('devices/101', { expectedUpdatedAt: await stamp(), device: { plcType: 'PLC' } }).expect(200);
    expect((await post('devices/batch/apply', { ...body, previewToken: preview.previewToken }).expect(409)).body.error.code).toBe('BATCH_PREVIEW_STALE');
    const fresh = (await post('devices/batch/preview', body).expect(200)).body;
    await post('devices/batch/apply', { ...body, changes: { device: { description: { operation: 'set', value: 'altered' } } }, previewToken: fresh.previewToken }).expect(409);
    await database.query(`CREATE TRIGGER reject_second BEFORE UPDATE ON device_references WHEN NEW.id=${second} AND NEW.description='batch' BEGIN SELECT RAISE(ABORT,'batch failure'); END`);
    await post('devices/batch/apply', { ...body, previewToken: fresh.previewToken }).expect(500);
    expect((await get('devices/101').expect(200)).body.device.description).toBe('Кириллица');
    expect((await get(`devices/${second}`).expect(200)).body.device.description).toBeNull();
  });
  it('assigns signals with no legacy ID and derives consistent card/summary totals', async () => {
    const id = (await create('NEW').expect(201)).body.device.id;
    await put(`devices/${id}/signals/11`, { count: 4 }).expect(200);
    expect((await put(`devices/${id}/signals/11`, { count: 8 }).expect(200)).body.device.signalCounts.AI).toBe(8);
    expect((await get('signals/summary').expect(200)).body.AI).toBe(11);
    expect(await select(`SELECT deviceId,deviceReferenceId,count,source FROM device_signals WHERE deviceReferenceId=${id}`)).toEqual([{ deviceId: null, deviceReferenceId: id, count: 8, source: 'manual' }]);
    await remove(`devices/${id}/signals/11`).expect(204);
    expect((await get('signals/summary').expect(200)).body.AI).toBe(3);
    expect(await select('SELECT totalCount FROM signals WHERE id=11')).toEqual([{ totalCount: 3 }]);
    expect(await select('SELECT COUNT(*) AS total FROM devices')).toEqual([{ total: 1 }]);
  });
  it('repeats auto-assignment without overwriting manual counts or restoring manual removals', async () => {
    await database.query("UPDATE signals SET category='КИП AI 2-провод' WHERE id IN (11,12)");
    await database.query("UPDATE kips SET connectionScheme='КИП AI 2-провод' WHERE deviceReferenceId=101");
    const body = { deviceIds: [101], signalCategory: 'кип ai 2-провод' };
    expect((await post('signals/auto-assign', body).expect(200)).body).toMatchObject({ created: 0, preserved: 2 });
    await put('devices/101/signals/11', { count: 9 }).expect(200); await remove('devices/101/signals/12').expect(204);
    expect((await post('signals/auto-assign', body).expect(200)).body).toMatchObject({ created: 0, preserved: 2 });
    expect((await get('devices/101').expect(200)).body.device.signalCounts).toEqual({ AI: 9, AO: 0, DI: 0, DO: 0 });
    const fresh = (await post('devices', { device: { posDesignation: 'FRESH', deviceType: 'Датчик', dataCategory: 'kip' }, kip: { connectionScheme: 'КИП AI 2-провод' } }).expect(201)).body.device.id;
    const newBody = { ...body, deviceIds: [fresh] };
    expect((await post('signals/auto-assign', newBody).expect(200)).body.created).toBe(2);
    expect((await post('signals/auto-assign', newBody).expect(200)).body.created).toBe(0);
    await put(`devices/${fresh}/signals/11`, { count: 6 }).expect(200); await post('signals/auto-assign', newBody).expect(200);
    expect((await get(`devices/${fresh}`).expect(200)).body.device.signalCounts.AI).toBe(6);
  });
  it('deletes dependent data while retaining historical legacy records', async () => {
    const child = (await post('devices', { device: { posDesignation: 'CHILD', deviceType: 'Датчик', parentDeviceReferenceId: 101 } }).expect(201)).body.device.id;
    await database.query(`UPDATE device_references SET updatedAt='2099-01-01T00:00:00.000Z' WHERE id=${child}`);
    await remove('devices/101', { expectedUpdatedAt: await stamp() }).expect(204); await get('devices/101').expect(404);
    const childCard = (await get(`devices/${child}`).expect(200)).body.device;
    expect(childCard.parentDeviceReferenceId).toBeNull();
    expect(Date.parse(childCard.updatedAt)).toBeGreaterThan(Date.parse('2099-01-01T00:00:00.000Z'));
    for (const table of ['kips','device_signals','device_identity_map']) expect(await select(`SELECT * FROM ${table} WHERE deviceReferenceId=101`)).toEqual([]);
    expect(await select('SELECT COUNT(*) AS total FROM devices')).toEqual([{ total: 1 }]); expect(await select('PRAGMA foreign_key_check')).toEqual([]);
    expect((await get('signals/summary').expect(200)).body).toEqual({ AI: 0, AO: 0, DI: 0, DO: 0 });
  });
  it('rejects all writes in an archived project while permitting reads', async () => {
    await database.query("UPDATE projects SET status='archived' WHERE id=1");
    const calls = [create('BLOCKED'), put('devices/101', { expectedUpdatedAt: null, device: { description: 'x' } }), put('devices/101/signals/11', { count: 1 }), remove('devices/101', { expectedUpdatedAt: null }), remove('devices/101/signals/11'), post('signals/auto-assign', { deviceIds: [101], signalCategory: 'Датчик' }), post('devices/batch/preview', { deviceIds: [101], changes: { device: { description: { operation: 'clear' } } } })];
    for (const call of calls) expect((await call.expect(409)).body.error.code).toBe('PROJECT_ARCHIVED'); await get('devices/101').expect(200);
  });
  it('requires migration 007 before accepting any writes', async () => {
    const legacy = await legacyFixture();
    try {
      await runVersionedMigrations(legacy, [canonicalDeviceIdentity]);
      expect((await request(appFor(legacy)).post(url('devices')).set('Authorization', 'Bearer user').send({ device: { posDesignation: 'X', deviceType: 'X' } }).expect(503)).body.error.code).toBe('MIGRATION_REQUIRED');
    } finally { await legacy.close(); }
  });
  it('repeats the full migration chain without changing data', async () => {
    const before = await select('SELECT * FROM device_signals');
    expect(await runVersionedMigrations(database)).toEqual([]);
    expect(await select('SELECT version FROM schema_migrations ORDER BY version')).toEqual([{ version: 6 }, { version: 7 }, { version: 8 }, { version: 9 }, { version: 10 }, { version: 11 }, { version: 12 }, { version: 13 }, { version: 14 }, { version: 15 }, { version: 16 }, { version: 17 }, { version: 18 }, { version: 19 }, { version: 20 }, { version: 21 }, { version: 22 }, { version: 23 }, { version: 24 }, { version: 25 }, { version: 26 }, { version: 27 }, { version: 28 }, { version: 29 }, { version: 30 }]);
    expect(await select('SELECT * FROM device_signals')).toEqual(before);
    await expect(database.query('UPDATE device_signals SET count=-1 WHERE id=13')).rejects.toThrow();
  });
  it('rejects foreign selection, empty changes and invalid clear/set actions before applying a batch', async () => {
    const foreign = (await create('FOREIGN', 2).expect(201)).body.device.id;
    await post('devices/batch/preview', { deviceIds: [101, foreign], changes: { device: { description: { operation: 'clear' } } } }).expect(404);
    await post('devices/batch/preview', { deviceIds: [101], changes: { device: { description: { operation: 'keep' } } } }).expect(400);
    await post('devices/batch/preview', { deviceIds: [101], changes: { device: { deviceType: { operation: 'clear' } } } }).expect(400);
    await post('devices/batch/preview', { deviceIds: [101], changes: { device: { description: { operation: 'set', value: null } } } }).expect(400);
    await post('devices/batch/preview', { deviceIds: [true], changes: { device: { description: { operation: 'clear' } } } }).expect(400);
    expect((await get('devices/101').expect(200)).body.device.description).toBe('Кириллица');
  });
  it('rolls back automatic assignments if a later selected device mismatches the signal category', async () => {
    await database.query("UPDATE signals SET category='КИП' WHERE id=11");
    const first = (await post('devices', { device: { posDesignation: 'AUTO1', deviceType: 'КИП' } }).expect(201)).body.device.id;
    const second = (await create('AUTO2').expect(201)).body.device.id;
    await post('signals/auto-assign', { deviceIds: [first, second], signalCategory: 'КИП' }).expect(400);
    expect((await get(`devices/${first}`).expect(200)).body.device.signalCounts.AI).toBe(0);
  });
  it.each([['devices/101/signals/11', { count: -1 }], ['devices/101/signals/11', { count: 1.5 }], ['devices/101', { device: { description: 'missing version' } }]])('validates request fields at %s', async (path, body) => {
    const response = await put(path, body).set('X-Request-Id', 'write-check').expect(400);
    expect(response.body.error).toMatchObject({ code: 'VALIDATION_ERROR', requestId: 'write-check' }); expect(Object.keys(response.body.error.fieldErrors).length).toBeGreaterThan(0);
  });
});
