import express from 'express';
import request from 'supertest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';
import { QueryTypes, Sequelize } from 'sequelize';
import { engineeringFixture } from './fixtures/engineering';
import { createProjectV2Router } from '../src/routes/projectV2Routes';
import { attachRequestContext } from '../src/middleware/requestContext';
import { errorHandler } from '../src/middleware/errorHandler';
import { WiringWriter } from '../src/services/WiringWriter';

jest.mock('../src/middleware/auth', () => ({ authenticateToken: (req: express.Request, res: express.Response, next: express.NextFunction) => { if (req.headers.authorization === 'Bearer engineer') { req.user = { id: 1, role: 'user', username: 'engineer', email: 'engineer@test' }; next(); } else res.status(401).end(); } }));
describe('canonical device scope for wiring exports', () => {
  let directory: string, database: Sequelize, writer: WiringWriter, app: express.Express;
  const prefix = '/api/v2/projects/1/wiring/export/preview', auth = 'Bearer engineer';
  beforeEach(async () => { directory = fs.mkdtempSync(path.join(os.tmpdir(), 'asuopt-wire-export-')); database = await engineeringFixture(path.join(directory, 'db.sqlite')); writer = new WiringWriter(database); const uploads = path.join(directory, 'uploads'); fs.mkdirSync(uploads); app = express(); app.use(express.json()); app.use(attachRequestContext); app.use('/api/v2/projects', createProjectV2Router(database, uploads)); app.use(errorHandler); });
  afterEach(async () => { await database.close(); fs.rmSync(directory, { recursive: true, force: true }); });
  const cable = (label: string) => writer.createCable(1, { requestKey: randomUUID(), content: { label, manufacturer: null, article: null, description: null, lengthM: null, lengthSource: null }, cores: [{ label: '01', kind: 'core', color: null, sectionMm2: null, description: null }] }, 1);
  test('selected scope includes distant end of complete circuit and counts each cable once', async () => {
    const first = await cable('001-К1'), second = await cable('002-К2'); await cable('003-Чужой путь');
    const start = await writer.createPoint(1, { requestKey: randomUUID(), content: { kind: 'device', deviceId: 101, label: '01', description: null } }, 1), middle = await writer.createPoint(1, { requestKey: randomUUID(), content: { kind: 'junction', cabinetId: null, label: '01', description: null } }, 1), end = await writer.createPoint(1, { requestKey: randomUUID(), content: { kind: 'junction', cabinetId: null, label: '02', description: null } }, 1), ids: string[] = [];
    for (const [item, from, to] of [[first, start.id, middle.id], [second, middle.id, end.id]] as const) {
      const [core] = await database.query<{ id: string }>('SELECT id FROM wire_cores WHERE cable_id=:id', { replacements: { id: item.id }, type: QueryTypes.SELECT });
      const edge = await writer.createConnection(1, { requestKey: randomUUID(), content: { kind: 'core', coreId: core.id, fromPointId: from, toPointId: to, sharing: { kind: 'shared', reason: 'Общая цепь' }, description: null } }, 1); ids.push(edge.id);
    }
    for (const label of ['01', '02']) await writer.createCircuit(1, { requestKey: randomUUID(), content: { label, kind: 'signal', description: null, instanceIds: [], connectionIds: ids } }, 1);
    const result = await request(app).post(prefix).set('Authorization', auth).send({ scope: { mode: 'selected', deviceIds: [101] } }).expect(200);
    expect(result.body).toMatchObject({ project: { id: 1 }, devices: 1, cables: 2, cores: 2, connections: 2, points: 3, circuits: 2, incompleteConnections: 0, sharedConnections: 2, scope: { mode: 'selected', deviceIds: [101] } });
    const all = await request(app).post(prefix).set('Authorization', auth).send({ scope: { mode: 'all' } }).expect(200); expect(all.body.cables).toBe(3);
  });
  test('empty filter returns empty preview; selected foreign IDs reject instead of expanding to all', async () => {
    await cable('001-К1');
    const empty = await request(app).post(prefix).set('Authorization', auth).send({ scope: { mode: 'filter', filter: { q: 'not present anywhere' } } }).expect(200); expect(empty.body).toMatchObject({ devices: 0, cables: 0, connections: 0 });
    const foreign = await request(app).post(prefix).set('Authorization', auth).send({ scope: { mode: 'selected', deviceIds: [999999] } }).expect(404); expect(foreign.body.error.code).toBe('EXPORT_DEVICE_NOT_FOUND');
    await request(app).post(prefix).set('Authorization', auth).send({ scope: { mode: 'selected', deviceIds: [] } }).expect(400);
    await request(app).post(prefix).send({ scope: { mode: 'all' } }).expect(401);
  });
});
