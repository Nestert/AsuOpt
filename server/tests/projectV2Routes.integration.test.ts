import express from 'express';
import request from 'supertest';
import { QueryTypes, Sequelize } from 'sequelize';
import { createProjectV2Router } from '../src/routes/projectV2Routes';
import { attachRequestContext } from '../src/middleware/requestContext';
import { errorHandler } from '../src/middleware/errorHandler';
import { canonicalDeviceIdentity } from '../src/migrations/006_canonical_device_identity';
import { runVersionedMigrations } from '../src/migrations/runner';
import { legacyFixture } from './fixtures/legacyDevices';

jest.mock('../src/middleware/auth', () => ({
  authenticateToken: (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.headers.authorization === 'Bearer test') next();
    else res.status(401).json({ error: { code: 'UNAUTHORIZED' } });
  },
}));

const appFor = (database: Sequelize) => {
  const app = express();
  app.use(attachRequestContext);
  app.use('/api/v2/projects', createProjectV2Router(database));
  app.use(errorHandler);
  return app;
};

const get = (app: express.Application, path: string) => request(app).get(`/api/v2/projects/${path}`).set('Authorization', 'Bearer test');

describe('project-scoped v2 read API', () => {
  let database: Sequelize;
  let app: express.Application;
  beforeEach(async () => {
    database = await legacyFixture();
    await runVersionedMigrations(database, [canonicalDeviceIdentity]);
    await database.query("INSERT INTO device_references(id,posDesignation,deviceType,project_id) VALUES(201,'0001','Клапан',2)");
    await database.query("INSERT INTO devices(id,deviceDesignation,project_id) VALUES(8,'0001',2)");
    await database.query('INSERT INTO device_identity_map VALUES(8,201)');
    await database.query('INSERT INTO device_signals(id,deviceId,signalId,count,project_id,deviceReferenceId) VALUES(21,8,11,10,2,201)');
    app = appFor(database);
  });
  afterEach(async () => { await database.close(); });

  it('returns compact project-scoped system/type groups without loading devices', async () => {
    await database.query("UPDATE device_references SET systemCode='   ' WHERE id=101");
    const first = await get(app, '1/devices/groups');
    expect(first.status).toBe(200);
    expect(first.body).toEqual(expect.arrayContaining([expect.objectContaining({ systemCode: null, count: 1 })]));
    expect(first.body.reduce((sum: number, group: { count: number }) => sum + group.count, 0)).toBe(1);
    const second = await get(app, '2/devices/groups');
    expect(second.body).toEqual([{ systemCode: null, deviceType: 'Клапан', count: 1 }]);
    expect((await get(app, '999/devices/groups')).status).toBe(404);
    expect((await request(app).get('/api/v2/projects/1/devices/groups')).status).toBe(401);
  });


  it('keeps identical designations independent and reports counts from assignments', async () => {
    const first = await get(app, '1/devices?limit=1').expect(200);
    const second = await get(app, '2/devices').expect(200);
    expect(first.body).toMatchObject({ total: 1, limit: 1, offset: 0, items: [{ id: 101, projectId: 1, posDesignation: '0001', dataCategory: 'kip', signalCounts: { AI: 3, AO: 0, DI: 2, DO: 0 } }] });
    expect(second.body.items).toEqual([expect.objectContaining({ id: 201, projectId: 2, posDesignation: '0001', signalCounts: { AI: 10, AO: 0, DI: 0, DO: 0 } })]);
    await get(app, '1/devices/201').expect(404);
    await get(app, '2/devices/101').expect(404);
    const card = await get(app, '1/devices/101').expect(200);
    const summary = await get(app, '1/signals/summary').expect(200);
    expect(card.body.device.signalCounts).toEqual(summary.body);
    expect(card.body.kip).toMatchObject({ deviceReferenceId: 101, measureUnit: 'мА' });
    expect(card.body.signals).toEqual([
      expect.objectContaining({ deviceId: 101, signalId: 11, type: 'AI', count: 3 }),
      expect.objectContaining({ deviceId: 101, signalId: 12, type: 'DI', count: 2 }),
    ]);
    expect((await get(app, '2/signals/summary').expect(200)).body.AI).toBe(10);
  });

  it('returns empty pages and zero summaries without using cached signal totals', async () => {
    expect((await get(app, '1/devices?offset=100').expect(200)).body).toEqual({ items: [], total: 1, limit: 100, offset: 100 });
    await database.query('DELETE FROM device_signals WHERE project_id=2');
    expect((await get(app, '2/signals/summary').expect(200)).body).toEqual({ AI: 0, AO: 0, DI: 0, DO: 0 });
    await get(app, '999/devices').expect(404);
    await request(app).get('/api/v2/projects/1/devices').expect(401);
  });

  it('searches text, filters category/system and treats SQL wildcards literally', async () => {
    expect((await get(app, '1/devices?q=Кириллица&dataCategory=kip&noSystem=true').expect(200)).body.total).toBe(1);
    expect((await get(app, '1/devices?q=0001').expect(200)).body.total).toBe(1);
    expect((await get(app, '1/devices?q=%25').expect(200)).body.total).toBe(0);
    expect((await get(app, '1/devices?q=_').expect(200)).body.total).toBe(0);
    expect((await get(app, '1/devices?dataCategory=zra').expect(200)).body.total).toBe(0);
    expect((await get(app, '1/devices?systemCode=Other').expect(200)).body.total).toBe(0);
    expect((await get(app, '2/devices?deviceType=Клапан').expect(200)).body.total).toBe(1);
  });

  it.each(['0/devices', 'x/devices', '1/devices?limit=0', '1/devices?limit=501', '1/devices?offset=-1',
    '1/devices?sort=project_id', '1/devices?noSystem=true&systemCode=SYS', '1/devices/9007199254740992'])('validates %s with field errors and request ID', async (path) => {
    const response = await get(app, path).set('X-Request-Id', 'v2-test').expect(400);
    expect(response.body.error).toMatchObject({ code: 'VALIDATION_ERROR', requestId: 'v2-test' });
    expect(Object.keys(response.body.error.fieldErrors).length).toBeGreaterThan(0);
  });

  it('returns an explicit migration-required error on an untouched database', async () => {
    const legacy = await legacyFixture();
    try {
      const response = await get(appFor(legacy), '1/devices').expect(503);
      expect(response.body.error.code).toBe('MIGRATION_REQUIRED');
      expect(await legacy.query("SELECT name FROM sqlite_master WHERE name='schema_migrations'", { type: QueryTypes.SELECT })).toEqual([]);
    } finally { await legacy.close(); }
  });

  it('supports archived project reads', async () => {
    await database.query("UPDATE projects SET status='archived' WHERE id=1");
    await get(app, '1/devices/101').expect(200);
  });

  it('pages a 10,000-device control set with a deterministic sort', async () => {
    await database.query(`WITH RECURSIVE series(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM series WHERE n<10000)
      INSERT INTO device_references(id,posDesignation,deviceType,project_id)
      SELECT 1000+n, printf('DEV-%05d',n), 'Датчик', 1 FROM series`);
    const page = await get(app, '1/devices?limit=25&offset=9000&sort=posDesignation&order=ASC').expect(200);
    expect(page.body.total).toBe(10001);
    expect(page.body.items).toHaveLength(25);
    expect(page.body.items[0].posDesignation).toBe('DEV-09000');
    expect(page.body.items.at(-1).posDesignation).toBe('DEV-09024');
  });
});
