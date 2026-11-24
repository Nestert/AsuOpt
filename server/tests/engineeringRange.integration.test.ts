import { randomUUID } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { QueryTypes } from 'sequelize';
import { createEngineeringRangeRouter } from '../src/routes/engineeringRangeRoutes';
import { engineeringFixture } from './fixtures/engineering';
import { SignalInstances } from '../src/services/SignalInstances';
import { errorHandler } from '../src/middleware/errorHandler';

it('previews source ranges for canonical project KIP and signal records without changing their text or review', async () => {
  const database = await engineeringFixture(':memory:');
  try {
    const app = express();
    app.use((req, _res, next) => {
      req.user = { id: Number(req.get('Actor') ?? 1), username: 'engineer', email: 'fixture@test', role: 'user' };
      next();
    });
    app.use('/projects', createEngineeringRangeRouter(database));
    app.use(errorHandler);
    const api = request(app);
    await database.query("UPDATE kips SET scale='0 – 1,5',measureUnit='МПа' WHERE deviceReferenceId=101");
    const url = '/projects/1/engineering/range-preview?kind=kip&id=101';
    const response = await api.get(url).expect(200).expect('Cache-Control', 'private, no-store');
    expect(response.body).toMatchObject({ status: 'candidate', source: { rangeText: '0 – 1,5', unitText: 'МПа' },
      value: { max: 1.5, siUnit: 'Pa', siMax: 1500000 } });
    await api.get(url).set('Actor', '2').expect(404);
    await api.get('/projects/2/engineering/range-preview?kind=kip&id=101').expect(404);

    const instances = new SignalInstances(database);
    const input = { deviceId: 101, signalId: 11, count: 1, nature: 'physical' as const };
    const preview = await instances.preview(1, input);
    const { instanceIds: [id] } = await instances.detail(1, { ...input, previewToken: preview.previewToken, requestKey: randomUUID() }, 1);
    const signal = await instances.get(1, id);
    await instances.update(1, id, { expectedUpdatedAt: signal.updatedAt,
      changes: { rangeMin: 0, rangeMax: 7200, measureUnit: 'm3/h', rangeText: '0-3600' } }, 1);
    const result = await api.get('/projects/1/engineering/range-preview?kind=signal&id=' + id).expect(200);
    expect(result.body).toMatchObject({ status: 'source_conflict', source: { numericMax: 7200, rangeText: '0-3600' } });
    expect(await instances.get(1, id)).toMatchObject({ review: 'unchecked', rangeMax: 7200, rangeText: '0-3600' });
    expect(await database.query('SELECT scale,measureUnit FROM kips WHERE deviceReferenceId=101', { type: QueryTypes.SELECT }))
      .toEqual([{ scale: '0 – 1,5', measureUnit: 'МПа' }]);
  } finally { await database.close(); }
});

it('records versions with actor and untouched source fields, detects stale forms and makes retries idempotent', async () => {
  const database = await engineeringFixture(':memory:');
  try {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.user = { id: Number(req.get('Actor') ?? 1), username: 'engineer', email: 'fixture@test', role: 'user' };
      next();
    });
    app.use('/projects', createEngineeringRangeRouter(database));
    app.use(errorHandler);
    const api = request(app);
    const url = '/projects/1/engineering/parameters?kind=kip&id=101';
    await database.query("UPDATE kips SET scale=' −0,5 – 1,5 ',measureUnit='МПа' WHERE deviceReferenceId=101");
    const before = (await api.get(url).expect(200)).body;
    expect(before).toMatchObject({ state: 'not_confirmed', record: null, preview: { status: 'candidate' } });
    const requestKey = randomUUID();
    const confirmation = { requestKey, sourceToken: before.sourceToken, expectedRevision: 0, decision: { method: 'candidate' } };
    const first = (await api.post(url).send(confirmation).expect(200)).body;
    expect(first).toMatchObject({
      revision: 1, actorId: 1, method: 'candidate', source: { rangeText: ' −0,5 – 1,5 ', unitText: 'МПа' },
      value: { kind: 'range', siMin: -500000, siMax: 1500000 }
    });
    expect((await api.post(url).send(confirmation).expect(200)).body).toEqual(first);
    await api.post(url).send({ ...confirmation, expectedRevision: 1 }).expect(409);
    await api.post(url).send({ ...confirmation, requestKey: randomUUID() }).expect(409);
    await database.query("UPDATE kips SET scale='0 ... 2' WHERE deviceReferenceId=101");
    await api.post(url).send({ ...confirmation, requestKey: randomUUID(), expectedRevision: 1 }).expect(409);
    const after = (await api.get(url).expect(200)).body;
    expect(after).toMatchObject({ state: 'stale', record: first });
    expect((await api.post(url).send(confirmation).expect(200)).body).toEqual(first);
    const second = (await api.post(url).send({
      ...confirmation, requestKey: randomUUID(), sourceToken: after.sourceToken, expectedRevision: 1,
    }).expect(200)).body;
    expect(second).toMatchObject({ revision: 2, source: { rangeText: '0 ... 2' }, value: { siMax: 2000000 } });
    expect((await api.get(url).expect(200)).body).toMatchObject({ state: 'confirmed', record: second });
    const history = (await api.get('/projects/1/engineering/parameters/history?kind=kip&id=101&limit=1&offset=1').expect(200)).body;
    expect(history).toMatchObject({ items: [first], total: 2, limit: 1, offset: 1 });

    await database.query("INSERT INTO project_members (project_id,user_id,role) VALUES(1,2,'reader')");
    await api.get(url).set('Actor','2').expect(200);
    await api.post(url).set('Actor','2').send(confirmation).expect(403);
    await api.get('/projects/2/engineering/parameters?kind=kip&id=101').expect(404);
    await database.query("UPDATE projects SET status='archived' WHERE id=1");
    await api.get(url).expect(200);
    await api.post(url).send({ ...confirmation, requestKey: randomUUID() }).expect(409);
    expect(await database.query('SELECT scale,measureUnit FROM kips WHERE deviceReferenceId=101', { type: QueryTypes.SELECT }))
      .toEqual([{ scale: '0 ... 2', measureUnit: 'МПа' }]);
  } finally { await database.close(); }
});

it('preserves valve labels and requires a documented decision for bare numbers', async () => {
  const database = await engineeringFixture(':memory:');
  try {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.user = { id: 1, username: 'engineer', email: 'fixture@test', role: 'user' };
      next();
    });
    app.use('/projects', createEngineeringRangeRouter(database));
    app.use(errorHandler);
    const api = request(app);
    await database.query("UPDATE device_references SET dataCategory='zra' WHERE id=101");
    await database.query("INSERT INTO zras(deviceReferenceId,nominalDiameter,pressureRating) VALUES(101,'DN 50','10')");
    const url = '/projects/1/engineering/parameters?kind=zra&id=101';
    const initial = (await api.get(url).expect(200)).body;
    expect(initial).toMatchObject({
      preview: { kind: 'nominals', dn: { status: 'candidate', value: 50 }, pn: { status: 'unqualified', original: '10' } },
    });
    const base = { requestKey: randomUUID(), sourceToken: initial.sourceToken, expectedRevision: 0 };
    await api.post(url).send({ ...base, decision: { method: 'candidate' } }).expect(409);
    await api.post(url).send({ ...base, decision: { method: 'manual_nominals', dn: 50, pn: 10, note: ' ' } }).expect(400);
    const manual = { method: 'manual_nominals', dn: 50, pn: 10, note: 'Подтверждено по паспорту' };
    const result = (await api.post(url).send({ ...base, decision: manual }).expect(200)).body;
    expect(result).toMatchObject({ source: { dnText: 'DN 50', pnText: '10' }, value: { kind: 'nominals', dn: 50, pn: 10 },
      method: 'manual', note: manual.note });
    await api.get('/projects/1/engineering/parameters?kind=kip&id=101').expect(404);
    await database.query('DELETE FROM zras WHERE deviceReferenceId=101');
    await database.query('DELETE FROM kips WHERE deviceReferenceId=101');
    await database.query('DELETE FROM device_signals WHERE deviceReferenceId=101');
    await database.query('DELETE FROM device_identity_map WHERE deviceReferenceId=101');
    await database.query('DELETE FROM device_references WHERE id=101');
    expect(await database.query('SELECT id FROM engineering_parameter_revisions', { type: QueryTypes.SELECT })).toEqual([]);
    expect(await database.query('PRAGMA foreign_key_check', { type: QueryTypes.SELECT })).toEqual([]);
  } finally { await database.close(); }
});

it('compares only confirmed current ranges in compatible units and reports incompatible quantities', async () => {
  const database = await engineeringFixture(':memory:');
  try {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.user = { id: 1, username: 'engineer', email: 'fixture@test', role: 'user' };
      next();
    });
    app.use('/projects', createEngineeringRangeRouter(database));
    app.use(errorHandler);
    const api = request(app);
    await database.query("UPDATE kips SET scale='0-20',measureUnit='мА' WHERE deviceReferenceId=101");
    const instances = new SignalInstances(database);
    const input = { deviceId: 101, signalId: 11, count: 1, nature: 'physical' as const };
    const { previewToken } = await instances.preview(1, input);
    const { instanceIds: [id] } = await instances.detail(1, { ...input, previewToken, requestKey: randomUUID() }, 1);
    const compare = '/projects/1/engineering/parameters/compare?leftKind=kip&leftId=101&rightKind=signal&rightId=' + id;
    const kip = '/projects/1/engineering/parameters?kind=kip&id=101';
    const signal = '/projects/1/engineering/parameters?kind=signal&id=' + id;
    const confirm = async (url: string, decision: object) => {
      const state = (await api.get(url).expect(200)).body;
      await api.post(url).send({ requestKey: randomUUID(), sourceToken: state.sourceToken,
        expectedRevision: state.record?.revision ?? 0, decision }).expect(200);
    };
    expect((await api.get(compare).expect(200)).body).toMatchObject({ status: 'unconfirmed', leftState: 'not_confirmed' });
    await confirm(kip, { method: 'candidate' });
    await confirm(signal, { method: 'manual_range', min: 0.004, max: 0.02, unit: 'A', note: 'Данные паспорта' });
    expect((await api.get(compare).expect(200)).body).toEqual({ status: 'range', relation: 'contains', quantity: 'current', siUnit: 'A' });
    await confirm(signal, { method: 'manual_range', min: 0, max: 20, unit: 'kPa', note: 'Другое измерение' });
    expect((await api.get(compare).expect(200)).body).toEqual({ status: 'incompatible' });
    await database.query("UPDATE kips SET scale='4-20' WHERE deviceReferenceId=101");
    expect((await api.get(compare).expect(200)).body).toMatchObject({ status: 'unconfirmed', leftState: 'stale' });
  } finally { await database.close(); }
});
