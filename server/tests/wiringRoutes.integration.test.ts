import express from 'express';
import request from 'supertest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';
import { Sequelize, QueryTypes } from 'sequelize';
import { engineeringFixture } from './fixtures/engineering';
import { createProjectV2Router } from '../src/routes/projectV2Routes';
import { attachRequestContext } from '../src/middleware/requestContext';
import { errorHandler } from '../src/middleware/errorHandler';
import { SignalInstances } from '../src/services/SignalInstances';

jest.mock('../src/middleware/auth', () => ({ authenticateToken: (req: express.Request, res: express.Response, next: express.NextFunction) => { if (req.headers.authorization === 'Bearer engineer') { req.user = { id: 1, role: 'user', username: 'engineer', email: 'engineer@test' }; next(); } else res.status(401).end(); } }));
describe('authenticated canonical wiring API', () => {
  let directory: string, database: Sequelize, app: express.Express;
  const prefix = '/api/v2/projects/1/wiring', auth = 'Bearer engineer';
  const cableInput = () => ({ requestKey: randomUUID(), content: { label: '001-Кабель', manufacturer: null, article: null, description: null, lengthM: null, lengthSource: null }, cores: [{ label: '01', kind: 'core', color: null, sectionMm2: null, description: null }] });
  beforeEach(async () => { directory = fs.mkdtempSync(path.join(os.tmpdir(), 'asuopt-wire-api-')); database = await engineeringFixture(path.join(directory, 'db.sqlite')); const uploads = path.join(directory, 'uploads'); fs.mkdirSync(uploads); app = express(); app.use(express.json()); app.use(attachRequestContext); app.use('/api/v2/projects', createProjectV2Router(database, uploads)); app.use(errorHandler); });
  afterEach(async () => { await database.close(); fs.rmSync(directory, { recursive: true, force: true }); });
  test('requires authentication for reads, creates and removal; does not create any records', async () => {
    await request(app).get(prefix + '/cables').expect(401); await request(app).post(prefix + '/cables').send(cableInput()).expect(401);
    await request(app).post(prefix + '/cables/' + randomUUID() + '/remove/apply').send({}).expect(401);
    expect(await database.query('SELECT * FROM wire_cables', { type: QueryTypes.SELECT })).toEqual([]);
  });
  test('normalizes UUID URLs; retains leading zeros, totals and repeat-safe create and edit', async () => {
    const input = cableInput(), created = await request(app).post(prefix + '/cables').set('Authorization', auth).send(input).expect(201), id = created.body.id;
    expect((await request(app).post(prefix + '/cables').set('Authorization', auth).send(input).expect(201)).body).toEqual(created.body);
    const list = await request(app).get(prefix + '/cables?limit=1').set('Authorization', auth).expect(200); expect(list.body).toMatchObject({ total: 1, limit: 1, offset: 0, items: [{ id, label: '001-Кабель', cores: 1 }] });
    expect((await request(app).get(prefix + '/cables/' + id.toUpperCase()).set('Authorization', auth).expect(200)).body).toEqual(created.body);
    const cores = await request(app).get(prefix + '/cables/' + id + '/cores').set('Authorization', auth).expect(200); expect(cores.body.items[0]).toMatchObject({ label: '01', cableId: id });
    const patch = { requestKey: randomUUID(), expectedUpdatedAt: created.body.updatedAt, changes: { lengthM: 0 } }, updated = await request(app).put(prefix + '/cables/' + id).set('Authorization', auth).send(patch).expect(200); expect(updated.body.lengthM).toBe(0);
    expect((await request(app).put(prefix + '/cables/' + id).set('Authorization', auth).send(patch).expect(200)).body).toEqual(updated.body);
  });
  test('rejects foreign project, forged project/actor, bad IDs and oversized list with canonical errors', async () => {
    const created = await request(app).post(prefix + '/cables').set('Authorization', auth).send(cableInput()).expect(201);
    const foreign = await request(app).get('/api/v2/projects/2/wiring/cables/' + created.body.id).set('Authorization', auth).expect(404); expect(foreign.body.error).toMatchObject({ code: 'WIRING_ENTITY_NOT_FOUND', requestId: expect.any(String) });
    const bad = await request(app).post(prefix + '/cables').set('Authorization', auth).send({ ...cableInput(), projectId: 2, actorId: 99 }).expect(400); expect(bad.body.error).toMatchObject({ fieldErrors: expect.any(Object), requestId: expect.any(String) });
    await request(app).get(prefix + '/cables/not-a-uuid').set('Authorization', auth).expect(400);
    await request(app).get(prefix + '/cables?limit=101').set('Authorization', auth).expect(400);
  });
  test('creates terminal, junction and jumper; requires explicit delete preview and retains physical wire after circuit removal', async () => {
    const strip = await request(app).post(prefix + '/strips').set('Authorization', auth).send({ requestKey: randomUUID(), content: { label: '001-XT', cabinetId: null, location: null, description: null } }).expect(201);
    const terminal = await request(app).post(prefix + '/points').set('Authorization', auth).send({ requestKey: randomUUID(), content: { kind: 'terminal', stripId: strip.body.id, label: '01', description: null } }).expect(201);
    const junction = await request(app).post(prefix + '/points').set('Authorization', auth).send({ requestKey: randomUUID(), content: { kind: 'junction', cabinetId: null, label: '02', description: null } }).expect(201);
    const edge = await request(app).post(prefix + '/connections').set('Authorization', auth).send({ requestKey: randomUUID(), content: { kind: 'jumper', label: '01', article: null, sectionMm2: null, fromPointId: terminal.body.id, toPointId: junction.body.id, sharing: { kind: 'exclusive' }, description: null } }).expect(201);
    const circuit = await request(app).post(prefix + '/circuits').set('Authorization', auth).send({ requestKey: randomUUID(), content: { label: '001-Цепь', kind: 'power', description: null, connectionIds: [edge.body.id], instanceIds: [] } }).expect(201);
    const blocked = await request(app).post(prefix + '/strips/' + strip.body.id + '/remove/preview').set('Authorization', auth).send({ expectedUpdatedAt: strip.body.updatedAt }).expect(200); expect(blocked.body.allowed).toBe(false);
    const base = prefix + '/circuits/' + circuit.body.id + '/remove', preview = await request(app).post(base + '/preview').set('Authorization', auth).send({ expectedUpdatedAt: circuit.body.updatedAt }).expect(200), input = { requestKey: randomUUID(), expectedUpdatedAt: circuit.body.updatedAt, previewToken: preview.body.previewToken, confirmation: 'УДАЛИТЬ ОБЪЕКТ ПРОВОДКИ' };
    await request(app).post(base + '/apply').set('Authorization', auth).send({ ...input, confirmation: 'да' }).expect(400);
    const removed = await request(app).post(base + '/apply').set('Authorization', auth).send(input).expect(200); expect((await request(app).post(base + '/apply').set('Authorization', auth).send(input).expect(200)).body).toEqual(removed.body);
    const retained = await request(app).get(prefix + '/connections/' + edge.body.id).set('Authorization', auth).expect(200); expect(retained.body).toMatchObject({ circuits: 0, fromPointId: terminal.body.id, toPointId: junction.body.id });
    expect(await database.query('PRAGMA foreign_key_check', { type: QueryTypes.SELECT })).toEqual([]);
  });
  test('restores a deleted cable receipt after archival while blocking a new key and preserving audit rows', async () => {
    const created = await request(app).post(prefix + '/cables').set('Authorization', auth).send(cableInput()).expect(201), base = prefix + '/cables/' + created.body.id + '/remove';
    const preview = await request(app).post(base + '/preview').set('Authorization', auth).send({ expectedUpdatedAt: created.body.updatedAt }).expect(200);
    const body = { expectedUpdatedAt: created.body.updatedAt, previewToken: preview.body.previewToken, confirmation: 'УДАЛИТЬ ОБЪЕКТ ПРОВОДКИ', requestKey: randomUUID() };
    const removed = await request(app).post(base + '/apply').set('Authorization', auth).send(body).expect(200);
    const audit = await database.query('SELECT * FROM wire_audit_events ORDER BY id', { type: QueryTypes.SELECT });
    await database.query("UPDATE projects SET status='archived' WHERE id=1");
    await request(app).get(prefix + '/cables/' + created.body.id).set('Authorization', auth).expect(404);
    expect((await request(app).post(base + '/apply').set('Authorization', auth).send(body).expect(200)).body).toEqual(removed.body);
    const rejected = await request(app).post(base + '/apply').set('Authorization', auth).send({ ...body, requestKey: randomUUID() }).expect(409); expect(rejected.body.error.code).toBe('PROJECT_ARCHIVED');
    expect(await database.query('SELECT * FROM wire_audit_events ORDER BY id', { type: QueryTypes.SELECT })).toEqual(audit);
    expect(await database.query('SELECT * FROM wire_cables', { type: QueryTypes.SELECT })).toEqual([]);
    expect(await database.query('SELECT * FROM wire_cores', { type: QueryTypes.SELECT })).toEqual([]);
  });
  test('archive is enforced by server; reads remain available', async () => {
    await database.query("UPDATE projects SET status='archived' WHERE id=1");
    const failed = await request(app).post(prefix + '/cables').set('Authorization', auth).send(cableInput()).expect(409); expect(failed.body.error.code).toBe('PROJECT_ARCHIVED');
    await request(app).get(prefix + '/cables').set('Authorization', auth).expect(200);
  });
  test('graph API is authenticated and project scoped; an empty graph remains explicitly empty', async () => {
    const created = await request(app).post(prefix + '/circuits').set('Authorization', auth).send({ requestKey: randomUUID(), content: { label: '001-Сигнал', kind: 'signal', description: null, instanceIds: [], connectionIds: [] } }).expect(201), url = prefix + '/circuits/' + created.body.id + '/graph';
    await request(app).get(url).expect(401);
    expect((await request(app).get(url).set('Authorization', auth).expect(200)).body).toMatchObject({ projectId: 1, circuit: { id: created.body.id }, connections: [], points: [], topology: { components: [], branches: [], missingEnds: [] } });
    await request(app).get(url + '?projectId=2').set('Authorization', auth).expect(400);
    await request(app).get('/api/v2/projects/2/wiring/circuits/' + created.body.id + '/graph').set('Authorization', auth).expect(404);
    const signals = new SignalInstances(database), input = { deviceId: 101, signalId: 11, count: 1, nature: 'unclassified' as const }, preview = await signals.preview(1, input), detailed = await signals.detail(1, { ...input, previewToken: preview.previewToken, requestKey: randomUUID() }, 1);
    const result = await request(app).get(prefix + '/instances/' + detailed.instanceIds[0] + '/graph').set('Authorization', auth).expect(200); expect(result.body).toMatchObject({ status: 'unclassified', assignedChannelId: null, circuits: [], paths: [], fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/) });
    await request(app).get('/api/v2/projects/2/wiring/instances/' + detailed.instanceIds[0] + '/graph').set('Authorization', auth).expect(404);
  });
  test('canonical device removal reports the wiring dependency as 409 and preserves archive/isolation precedence', async () => {
    await request(app).post(prefix + '/points').set('Authorization', auth).send({ requestKey: randomUUID(), content: { kind: 'device', deviceId: 101, label: '01', description: null } }).expect(201);
    const device = await request(app).get('/api/v2/projects/1/devices/101').set('Authorization', auth).expect(200), before = await database.query('SELECT * FROM device_signals ORDER BY id', { type: QueryTypes.SELECT });
    const failed = await request(app).delete('/api/v2/projects/1/devices/101').set('Authorization', auth).send({ expectedUpdatedAt: device.body.device.updatedAt }).expect(409);
    expect(failed.body.error).toMatchObject({ code: 'DEVICE_WIRING_IN_USE', requestId: expect.any(String) }); expect(failed.body.error.message).toContain('контакты');
    await request(app).delete('/api/v2/projects/2/devices/101').set('Authorization', auth).send({ expectedUpdatedAt: device.body.device.updatedAt }).expect(404);
    await database.query("UPDATE projects SET status='archived' WHERE id=1");
    const archived = await request(app).delete('/api/v2/projects/1/devices/101').set('Authorization', auth).send({ expectedUpdatedAt: device.body.device.updatedAt }).expect(409); expect(archived.body.error.code).toBe('PROJECT_ARCHIVED');
    expect(await database.query('SELECT * FROM device_signals ORDER BY id', { type: QueryTypes.SELECT })).toEqual(before);
  });
});
