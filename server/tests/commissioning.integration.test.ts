import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { createProjectV2Router } from '../src/routes/projectV2Routes';
import { errorHandler } from '../src/middleware/errorHandler';
import { ProjectRevisions } from '../src/services/ProjectRevisions';
import { SignalInstances } from '../src/services/SignalInstances';
import { engineeringFixture } from './fixtures/engineering';

jest.mock('../src/middleware/auth', () => ({
  authenticateToken: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    req.user = { id: Number(req.get('Actor') ?? 1), username: 'engineer', email: 'fixture@test', role: 'user' };
    next();
  },
}));

it('marks only affected cases for retest and preserves both earlier and repeated attempts', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'asuopt-commissioning-'));
  const uploads = path.join(directory, 'uploads');
  await fs.mkdir(uploads);
  const database = await engineeringFixture(path.join(directory, 'test.sqlite'));
  try {
    const releases = new ProjectRevisions(database, uploads);
    const release = (name: string) => releases.create(1, { name, comment: '', requestKey: randomUUID(), versionIds: [] }, 1);
    const signals = new SignalInstances(database);
    const input = { deviceId: 101, signalId: 11, count: 1, nature: 'physical' as const };
    const preview = await signals.preview(1, input);
    const { instanceIds: [signalId] } = await signals.detail(1, { ...input, previewToken: preview.previewToken, requestKey: randomUUID() }, 1);
    const circuitId = randomUUID();
    await database.query(`INSERT INTO wire_circuits(id,project_id,label,kind,created_by,created_at,updated_at)
      VALUES(:circuitId,1,'Цепь 01','signal',1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)`, { replacements: { circuitId } });
    await database.query('INSERT INTO wire_circuit_instances(project_id,circuit_id,instance_id) VALUES(1,:circuitId,:signalId)',
      { replacements: { circuitId, signalId } });
    const firstRelease = await release('Монтаж 01');
    const stable = randomUUID(), changed = randomUUID();
    const content = {
      name: 'Проверка входов', releaseId: firstRelease.id, cases: [
        { id: stable, name: 'Маркировка', expected: 'Проверить бирку', signalId: null, circuitId: null, requirement: null },
        { id: changed, name: 'Аналоговый вход', expected: 'Проверить измерение', signalId, circuitId, requirement: null },
      ],
    };
    const app = express();
    app.use(express.json());
    app.use('/projects', createProjectV2Router(database, uploads));
    app.use(errorHandler);
    const api = request(app), base = '/projects/1/commissioning-sheets';
    const sheet = (await api.post(base).send({ requestKey: randomUUID(), stage: 'fat', content }).expect(201)).body;
    const url = base + '/' + sheet.sheetId;
    const attempt = (key: string, version = 1, prior: string | null = null) => ({
      requestKey: key, expectedVersion: version, expectedAttemptId: prior, outcome: 'passed', actual: 'Состояние подтверждено',
      performedAt: '2026-11-24T05:20:00Z', performerId: 1, evidenceVersionId: null, note: null,
    });
    const stableInput = attempt(randomUUID());
    const stablePath = url + '/cases/' + stable + '/attempts', changedPath = url + '/cases/' + changed + '/attempts';
    const stableAttempt = (await api.post(stablePath).send(stableInput).expect(201)).body;
    expect((await api.post(stablePath).send(stableInput).expect(201)).body).toEqual(stableAttempt);
    const changedAttempt = (await api.post(changedPath).send(attempt(randomUUID())).expect(201)).body;
    const signal = await signals.get(1, signalId);
    await signals.update(1, signalId, { expectedUpdatedAt: signal.updatedAt, changes: { name: 'Новое имя', rangeText: '0-20', measureUnit: 'mA' } }, 1);
    const second = await release('Монтаж 02');
    const sourceSignals = base + '/releases/';
    expect((await api.get(sourceSignals + firstRelease.id + '/signals').expect(200)).body)
      .toMatchObject({ total: 1, items: [{ id: signalId, name: null }] });
    expect((await api.get(sourceSignals + second.id + '/signals').query({ q: 'НОВОЕ', limit: 1 }).expect(200)).body)
      .toMatchObject({ total: 1, limit: 1, offset: 0, items: [{ id: signalId, name: 'Новое имя' }] });
    expect((await api.get(sourceSignals + second.id + '/signals').query({ offset: 1 }).expect(200)).body)
      .toMatchObject({ total: 1, offset: 1, items: [] });
    await api.get('/projects/2/commissioning-sheets/releases/' + firstRelease.id + '/signals').expect(404);
    const version2 = { ...content, releaseId: second.id };
    await api.post(url + '/versions').send({ requestKey: randomUUID(), expectedVersion: 1, content: version2 }).expect(201);
    const current = (await api.get(url).expect(200)).body;
    expect(current.cases).toMatchObject([
      { id: stable, status: 'passed', attempt: { id: stableAttempt.id } },
      { id: changed, status: 'retest', attempt: { id: changedAttempt.id }, basis: { circuit: { id: circuitId, label: 'Цепь 01', signals: [signalId] } } },
    ]);
    await api.post(changedPath).send(attempt(randomUUID(), 1, changedAttempt.id)).expect(409);
    const retry = (await api.post(changedPath).send({ ...attempt(randomUUID(), 2, changedAttempt.id), outcome: 'failed', actual: 'Нужно проверить калибровку' }).expect(201)).body;
    expect((await api.get(url + '/versions/1').expect(200)).body.cases[1]).toMatchObject({ status: 'passed', attempt: { id: changedAttempt.id } });
    expect((await api.get(url + '?status=failed').expect(200)).body.cases).toMatchObject([{ id: changed, status: 'failed', attempt: { id: retry.id } }]);
    await api.post(changedPath).send(attempt(randomUUID(), 2, changedAttempt.id)).expect(409);
    const withEvidence = { ...attempt(randomUUID(), 2, retry.id), evidenceVersionId: 7, note: 'После настройки' };
    const final = (await api.post(changedPath).send(withEvidence).expect(201)).body;
    expect(final).toMatchObject({ sequence: 2, outcome: 'passed', evidence: { id: 7, documentId: 5, versionNumber: 1 } });
    const attempts = await api.get(url + '/versions/2/cases/' + changed + '/attempts').expect(200);
    expect(attempts.body.items).toMatchObject([{ id: final.id, outcome: 'passed' }, { id: retry.id, outcome: 'failed' }]);
    const exported = await api.get(url + '/versions/2/export').buffer(true).parse((response, callback) => {
      const chunks: Buffer[] = [];
      response.on('data', chunk => chunks.push(Buffer.from(chunk)));
      response.on('end', () => callback(null, Buffer.concat(chunks)));
    }).expect(200);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(exported.body);
    expect(book.getWorksheet('Лист испытаний')?.getCell('B10').value).toBe(second.name);
    expect(book.getWorksheet('Протокол')?.getCell('M2').value).toBe(1);
    expect(book.getWorksheet('Попытки версии')?.getRow(2).values).toEqual(expect.arrayContaining([retry.id, 'Не прошло']));
    expect(book.getWorksheet('Попытки версии')?.getRow(3).values).toEqual(expect.arrayContaining([final.id, 'Прошло', 'После настройки']));
    await database.query("INSERT INTO project_members (project_id,user_id,role) VALUES(1,2,'reader')");
    await api.get(url).set('Actor','2').expect(200);
    await api.post(changedPath).set('Actor','2').send(attempt(randomUUID(), 2, retry.id)).expect(403);
    await api.get('/projects/2/commissioning-sheets/' + sheet.sheetId).expect(404);
    await database.query("UPDATE projects SET status='archived' WHERE id=1");
    await api.post(changedPath).send(attempt(randomUUID(), 2, final.id)).expect(409);
  } finally {
    await database.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
});
