import express from 'express';
import request from 'supertest';
import { randomUUID } from 'crypto';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import type { Sequelize } from 'sequelize';
import { engineeringFixture } from './fixtures/engineering';
import { attachRequestContext } from '../src/middleware/requestContext';
import { createProjectV2Router } from '../src/routes/projectV2Routes';
import { errorHandler } from '../src/middleware/errorHandler';
import { ProjectDeviceWriter } from '../src/services/ProjectDeviceWriter';

jest.mock('../src/middleware/auth', () => ({
  authenticateToken: (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.headers.authorization !== 'Bearer estimate') { res.sendStatus(401); return; }
    req.user = { id: 1, role: 'user', username: 'Инженер', email: 'engineer@invalid.test' }; next();
  },
}));

describe('saved estimate variants and reviewed quote imports', () => {
  let directory: string, db: Sequelize, app: express.Express;
  const base = '/api/v2/projects/1/bom', variants = base + '/variants', auth = 'Bearer estimate';
  const body = { name: 'Резервный вариант', materials: [], extras: [], labor: [] };
  const header = 'key;unitMinor;currency;vat;date;source;conditions\r\n';
  const csv = (key: string) => header + key + ';00000;RUB;included;2026-11-18;КП 0007;"Самовывоз; по заявке"';
  const post = (url: string, data: object) => request(app).post(url).set('Authorization', auth).send(data);
  const get = (url: string) => request(app).get(url).set('Authorization', auth);
  const addDevice = (project: number, designation: string) => new ProjectDeviceWriter(db).create(project, {
    device: { posDesignation: designation, deviceType: 'Датчик', dataCategory: 'kip' },
    kip: { manufacturer: 'Завод', article: '0007', exVersion: designation },
  });
  beforeEach(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'asuopt-estimates-'));
    db = await engineeringFixture(path.join(directory, 'db.sqlite'));
    const uploads = path.join(directory, 'uploads'); await fs.mkdir(uploads);
    app = express(); app.use(express.json(), attachRequestContext);
    app.use('/api/v2/projects', createProjectV2Router(db, uploads), errorHandler);
  });
  afterEach(async () => { await db.close(); await fs.rm(directory, { recursive: true, force: true }); });

  test('paginates project variants, rejects stale edits, and replays successful saves after archiving', async () => {
    const create = { requestKey: randomUUID(), content: body };
    const first = (await post(variants, create).expect(201)).body;
    expect(first).toMatchObject({ projectId: 1, version: 1, content: body, createdBy: 1 });
    expect((await post(variants, create).expect(201)).body).toEqual(first);
    await post(variants, { ...create, content: { ...body, name: 'Другое' } }).expect(409);
    expect((await get(variants + '?limit=1&offset=0').expect(200)).body).toMatchObject({ total: 1, limit: 1, items: [{ id: first.id, name: body.name }] });
    await get('/api/v2/projects/2/bom/variants/' + first.id).expect(404);
    await request(app).get(variants).expect(401);
    const url = variants + '/' + first.id;
    const edit = { requestKey: randomUUID(), expectedVersion: 1, content: { ...body, name: 'Вариант после проверки' } };
    const second = (await request(app).put(url).set('Authorization', auth).send(edit).expect(200)).body;
    expect(second).toMatchObject({ version: 2, content: { name: edit.content.name } });
    await request(app).put(url).set('Authorization', auth).send({ ...edit, requestKey: randomUUID() }).expect(409);
    await db.query("UPDATE projects SET status='archived' WHERE id=1");
    expect((await request(app).put(url).set('Authorization', auth).send(edit).expect(200)).body).toEqual(second);
    await post(variants, { ...create, requestKey: randomUUID() }).expect(409);
    expect((await get(url).expect(200)).body).toEqual(second);
  });

  test('applies only an exact reviewed CSV to its project variant; errors and stale previews leave the variant unchanged', async () => {
    const own = await addDevice(1, 'Ex ia');
    await addDevice(2, 'Ex d');
    const local = (await get(base).expect(200)).body.items.find((row: { article: string }) => row.article === '0007');
    const foreign = (await get('/api/v2/projects/2/bom').expect(200)).body.items.find((row: { article: string }) => row.article === '0007');
    const initial = (await post(variants, { requestKey: randomUUID(), content: { ...body, materials: [{ key: local.key, price: null, reserveBasisPoints: 500, roundWhole: true }] } }).expect(201)).body;
    const url = variants + '/' + initial.id, previewPath = url + '/prices/preview', applyPath = url + '/prices/apply';
    const preview = async (csv: string) => (await post(previewPath, { csv }).expect(200)).body;
    await get('/api/v2/projects/2/bom/variants/' + initial.id).expect(404);
    const invalid = await preview(csv(foreign.key));
    expect(invalid).toMatchObject({ valid: false, previewToken: null, items: [{ row: 2, issue: { code: 'UNKNOWN_KEY' } }] });
    const duplicate = await preview(csv(local.key) + '\r\n' + csv(local.key).split('\r\n')[1]);
    expect(duplicate).toMatchObject({ valid: false, items: [{ row: 2, issue: { code: 'DUPLICATE_KEY' } }, { row: 3, issue: { code: 'DUPLICATE_KEY' } }] });
    const mixed = csv(local.key) + '\r\n' + csv(foreign.key).split('\r\n')[1];
    expect(await preview(mixed)).toMatchObject({ valid: false, previewToken: null, items: [{ row: 2, issue: null }, { row: 3, issue: { code: 'UNKNOWN_KEY' } }] });
    const source = '\uFEFF' + csv(local.key), reviewed = await preview(source);
    expect(reviewed).toMatchObject({ valid: true, version: 1, items: [{ key: local.key, before: null, price: { unitMinor: 0, source: 'КП 0007', conditions: 'Самовывоз; по заявке' } }] });
    expect((await get(url).expect(200)).body).toEqual(initial);
    await post(applyPath, { csv: mixed, previewToken: reviewed.previewToken, requestKey: randomUUID() }).expect(409);
    await post(applyPath, { csv: source.replace('КП 0007', 'КП 0008'), previewToken: reviewed.previewToken, requestKey: randomUUID() }).expect(409);
    await new ProjectDeviceWriter(db).update(1, own.device.id, { expectedUpdatedAt: own.device.updatedAt, clearPreviousParameters: false, device: { posDesignation: 'Другое обозначение' } });
    await post(applyPath, { csv: source, previewToken: reviewed.previewToken, requestKey: randomUUID() }).expect(409);
    expect((await get(url).expect(200)).body).toEqual(initial);

    const fresh = await preview(source);
    const command = { csv: source, previewToken: fresh.previewToken, requestKey: randomUUID() };
    const applied = (await post(applyPath, command).expect(200)).body;
    expect(applied).toMatchObject({ version: 2, content: { materials: [{ key: local.key, reserveBasisPoints: 500, roundWhole: true, price: { unitMinor: 0, currency: 'RUB' } }] } });
    expect((await post(applyPath, command).expect(200)).body).toEqual(applied);
    await post(applyPath, { ...command, requestKey: randomUUID() }).expect(409);
    await db.query("UPDATE projects SET status='archived' WHERE id=1");
    expect((await post(applyPath, command).expect(200)).body).toEqual(applied);
    await post(applyPath, { ...command, requestKey: randomUUID() }).expect(409);
  });
});
