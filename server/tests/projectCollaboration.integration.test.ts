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

jest.mock('../src/middleware/auth', () => ({
  ...jest.requireActual('../src/middleware/auth'),
  authenticateToken: (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const id = Number(req.get('Authorization'));
    if (!id) { res.sendStatus(401); return; }
    req.user = { id, username: 'fixture', email: 'fixture@example.test', role: 'user' };
    next();
  },
}));

describe('project tasks and engineering remarks', () => {
  let db: Sequelize, root: string, app: express.Application;
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'asuopt-collaboration-'));
    db = await engineeringFixture(path.join(root, 'data.sqlite'));
    await db.query("INSERT INTO users VALUES(3,'reader','reader@test','synthetic','user',1,'original','original')");
    await db.query("INSERT INTO project_members VALUES(1,2,'editor'),(1,3,'reader')");
    app = express();
    app.use(express.json());
    app.use('/projects', createProjectV2Router(db, path.join(root, 'uploads')));
    app.use(notFoundHandler, errorHandler);
  });
  afterEach(async () => { await db.close(); await fs.rm(root, { recursive: true, force: true }); });
  const get = (url: string, user = 1) => request(app).get('/projects/' + url).set('Authorization', String(user));
  const post = (url: string, body: object, user = 1) => request(app).post('/projects/' + url).set('Authorization', String(user)).send(body);
  const put = (url: string, body: object, user = 1) => request(app).put('/projects/' + url).set('Authorization', String(user)).send(body);
  const task = () => ({ requestKey: randomUUID(), title: 'Сверить диапазоны', details: 'Источник: паспорт', assigneeId: 2, dueDate: '2027-02-28', status: 'open' });
  const remark = (targetKind = 'device', targetId = 101) => ({ requestKey: randomUUID(), targetKind, targetId, text: 'Проверить исходные данные' });
  const rows = (sql: string) => db.query(sql, { type: QueryTypes.SELECT });

  it('creates a task once with a validated responsible editor and deadline, and keeps completed tasks separate from engineering review', async () => {
    const input = task();
    await post('1/tasks', { ...input, dueDate: '2027-02-29' }).expect(400);
    await post('1/tasks', { ...input, assigneeId: 3 }).expect(409);
    await post('2/tasks', input).expect(409);
    await post('1/tasks', input, 3).expect(403);
    const created = (await post('1/tasks', input).expect(201)).body;
    expect(created).toMatchObject({ id: input.requestKey, assignee: { id: 2, canEdit: true }, createdBy: { id: 1 },
      title: input.title, dueDate: input.dueDate, status: 'open', completedAt: null });
    await post('1/tasks', input).expect(201, created);
    await post('1/tasks', { ...input, title: 'Другой ввод' }).expect(409);
    expect((await get('1/tasks?assigneeId=2&status=open&limit=1', 3).expect(200)).body).toMatchObject({ total: 1, limit: 1 });
    expect((await get('2/tasks', 3).expect(404)).body.error.code).toBe('PROJECT_NOT_FOUND');

    const before = await rows('SELECT * FROM project_quality_runs');
    const { requestKey: _, ...fields } = input;
    const complete = { ...fields, status: 'done', expectedUpdatedAt: created.updatedAt };
    await put('2/tasks/' + created.id, complete).expect(404);
    const saved = (await put('1/tasks/' + created.id, complete, 2).expect(200)).body;
    expect(saved).toMatchObject({ status: 'done', completedAt: expect.any(String), updatedBy: { id: 2 } });
    await put('1/tasks/' + created.id, complete).expect(409);
    expect(await rows('SELECT * FROM project_quality_runs')).toEqual(before);
    expect(await rows('SELECT COUNT(*) AS total FROM project_tasks')).toEqual([{ total: 1 }]);
  });

  it('anchors remarks to a device or a document in the same project and preserves the remark after target removal', async () => {
    await post('1/remarks', remark('document', 6)).expect(404);
    await post('2/remarks', remark()).expect(404);
    await post('1/remarks', remark(), 3).expect(403);
    const input = remark();
    const device = (await post('1/remarks', input, 2).expect(201)).body;
    expect(device).toMatchObject({ targetKind: 'device', targetId: 101, targetLabel: '0001', targetAvailable: true,
      status: 'open', text: input.text, createdBy: { id: 2 } });
    await post('1/remarks', input, 2).expect(201, device);
    const document = (await post('1/remarks', remark('document', 5)).expect(201)).body;
    expect(document).toMatchObject({ targetKind: 'document', targetLabel: 'Чертёж', targetAvailable: true });
    await get('1/remarks?targetKind=device', 3).expect(400);
    const filtered = (await get('1/remarks?targetKind=device&targetId=101', 3).expect(200)).body;
    expect(filtered).toMatchObject({ total: 1, items: [device] });
    const resolved = (await put('1/remarks/' + device.id, { status: 'resolved', expectedUpdatedAt: device.updatedAt }, 2).expect(200)).body;
    expect(resolved).toMatchObject({ status: 'resolved', resolvedAt: expect.any(String) });
    await db.query('DELETE FROM device_signals WHERE deviceReferenceId=101');
    await db.query('DELETE FROM kips WHERE deviceReferenceId=101');
    await db.query('DELETE FROM device_identity_map WHERE deviceReferenceId=101');
    await db.query('DELETE FROM device_references WHERE id=101');
    expect((await get('1/remarks?targetKind=device&targetId=101', 3).expect(200)).body.items[0]).toMatchObject({
      targetLabel: '0001', targetAvailable: false, status: 'resolved',
    });
  });

  it('keeps historical assignees after role removal and prevents editing tasks or remarks in the archive', async () => {
    const created = (await post('1/tasks', task()).expect(201)).body;
    await request(app).delete('/projects/1/members/2').set('Authorization', '1').expect(204);
    expect((await get('1/tasks').expect(200)).body.items[0].assignee).toMatchObject({ id: 2, canEdit: false });
    await get('1/tasks', 2).expect(404);
    await db.query("UPDATE projects SET status='archived' WHERE id=1");
    await get('1/tasks', 3).expect(200);
    await post('1/tasks', { ...task(), assigneeId: 1 }).expect(409);
    await post('1/remarks', remark()).expect(409);
    const update = { title: created.title, details: created.details, assigneeId: 1, dueDate: created.dueDate, status: 'done', expectedUpdatedAt: created.updatedAt };
    await put('1/tasks/' + created.id, update).expect(409);
  });
});
