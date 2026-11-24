import { randomUUID } from 'node:crypto';
import express from 'express';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { createControlLoopRouter } from '../src/routes/controlLoopRoutes';
import { errorHandler } from '../src/middleware/errorHandler';
import { ProjectEngineeringParameters } from '../src/services/ProjectEngineeringParameters';
import { SignalInstances } from '../src/services/SignalInstances';
import { engineeringFixture } from './fixtures/engineering';

it('freezes a contour revision and its checked range, preserves review history, and protects project boundaries', async () => {
  const database = await engineeringFixture(':memory:');
  try {
    const instances = new SignalInstances(database);
    const detail = { deviceId: 101, signalId: 11, count: 1, nature: 'physical' as const };
    const planned = await instances.preview(1, detail);
    const { instanceIds: [signalId] } = await instances.detail(1, { ...detail, previewToken: planned.previewToken, requestKey: randomUUID() }, 1);
    const parameters = new ProjectEngineeringParameters(database);
    async function confirm(max: number) {
      const subject = { kind: 'signal', id: signalId } as const;
      const current = await parameters.get(1, 1, subject);
      return parameters.confirm(1, 1, subject, { requestKey: randomUUID(),
        expectedRevision: current.record?.revision ?? 0, sourceToken: current.sourceToken,
        decision: { method: 'manual_range', unit: 'bar', min: 0, max, note: 'Паспорт' },
      });
    }
    const firstRange = await confirm(12);
    const app = express();
    app.use(express.json(), (req, _res, next) => {
      req.user = { id: Number(req.get('Actor') ?? 1), username: 'engineer', email: 'fixture@test', role: 'user' };
      next();
    });
    app.use('/projects', createControlLoopRouter(database));
    app.use(errorHandler);
    const api = request(app), base = '/projects/1/control-loops';
    const content = {
      name: 'Контур давления', source: { title: 'Перечень требований', revision: '01', documentVersionId: 7 },
      deviceIds: [101], signalIds: [signalId], rules: [{
        id: randomUUID(), kind: 'alarm', name: 'Верхний предел', mode: null, delayMs: 1000, reset: 'manual',
        condition: { kind: 'threshold', signalId, operator: 'gte', value: 1, unit: 'MPa' },
        action: { kind: 'notify', message: 'Высокое давление' },
      }],
    };
    const payload = { code: '001-Р', requestKey: randomUUID(), content };
    await api.post(base).send({ ...payload, content: { ...content, deviceIds: [201] } }).expect(404);
    await api.post(base).send({ ...payload, content: { ...content, source: { ...content.source, documentVersionId: 999 } } }).expect(404);
    const first = (await api.post(base).send(payload).expect(201)).body;
    const url = base + '/' + first.loopId;
    expect(first).toMatchObject({ version: 1, code: '001-Р', content, references: { signals: [{ id: signalId, range: { id: firstRange.id } }] } });
    expect((await api.post(base).send(payload).expect(201)).body).toEqual(first);
    await api.post(base).send({ ...payload, requestKey: randomUUID(), code: '001-р' }).expect(409);
    await api.get('/projects/2/control-loops/' + first.loopId).expect(404);

    const initial = (await api.get(url).expect(200)).body;
    expect(initial).toMatchObject({ issues: [], review: null, revision: first });
    const accepted = { requestKey: randomUUID(), expectedVersion: 1, checkToken: initial.checkToken, note: 'Сопоставлено с заданием' };
    const review = (await api.post(url + '/review').send(accepted).expect(201)).body;
    expect(review).toMatchObject({ version: 1, actorId: 1 });
    expect((await api.post(url + '/review').send(accepted).expect(201)).body).toEqual(review);

    const changedRange = await confirm(15);
    const after = (await api.get(url).expect(200)).body;
    expect(after).toMatchObject({ issues: [{ code: 'range_changed', signalId }], review: null, revision: first });
    await api.post(url + '/review').send({ ...accepted, requestKey: randomUUID() }).expect(409);
    await api.post(url + '/review').send({ ...accepted, requestKey: randomUUID(), checkToken: after.checkToken }).expect(409);

    const updated = { requestKey: randomUUID(), expectedVersion: 1,
      content: { ...content, source: { ...content.source, revision: '02' } } };
    const latest = (await api.post(url + '/versions').send(updated).expect(201)).body;
    expect(latest).toMatchObject({ version: 2, references: { signals: [{ range: { id: changedRange.id } }] } });
    await api.post(url + '/versions').send({ ...updated, requestKey: randomUUID() }).expect(409);
    const historical = (await api.get(url + '/versions/1').expect(200)).body;
    expect(historical).toEqual({ revision: first, reviews: [review] });
    expect((await api.get(base).query({ q: 'ДАВЛЕНИЯ' }).expect(200)).body).toMatchObject({ total: 1, items: [{ code: '001-Р', version: 2 }] });
    const file = await api.get(url + '/versions/1/export').buffer(true).parse((response, callback) => {
      const chunks: Buffer[] = [];
      response.on('data', chunk => chunks.push(Buffer.from(chunk)));
      response.on('end', () => callback(null, Buffer.concat(chunks)));
    }).expect(200);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(file.body);
    expect(book.getWorksheet('Матрица')?.getRow(2).values).toEqual(expect.arrayContaining([content.rules[0].id, signalId, 1, 'MPa', 'Высокое давление', 1000]));
    expect(book.getWorksheet('Сигналы')?.getRow(2).values).toEqual(expect.arrayContaining([firstRange.id, 12, 1200000]));
    expect(book.getWorksheet('Подтверждения')?.getCell('C2').value).toBe(accepted.note);
    await api.get('/projects/2/control-loops/' + first.loopId + '/versions/1/export').expect(404);

    await database.query('DELETE FROM document_versions WHERE id=7');
    const broken = (await api.get(url).expect(200)).body;
    expect(broken.issues).toEqual([{ code: 'source_missing' }]);
    expect((await api.get(url + '/versions/1').expect(200)).body).toEqual(historical);

    await database.query("INSERT INTO project_members (project_id,user_id,role) VALUES(1,2,'reader')");
    await api.get(url).set('Actor', '2').expect(200);
    await api.post(url + '/versions').set('Actor', '2').send(updated).expect(403);
    await database.query("UPDATE projects SET status='archived' WHERE id=1");
    await api.get(url).expect(200);
    await api.post(url + '/versions').send(updated).expect(409);
  } finally {
    await database.close();
  }
});
