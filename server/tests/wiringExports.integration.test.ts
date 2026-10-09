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
import ExcelJS from 'exceljs';
import type { Response as AgentResponse } from 'superagent';

jest.mock('../src/middleware/auth', () => ({ authenticateToken: (req: express.Request, res: express.Response, next: express.NextFunction) => { if (req.headers.authorization === 'Bearer engineer') { req.user = { id: 1, role: 'user', username: 'engineer', email: 'engineer@test' }; next(); } else res.status(401).end(); } }));
describe('canonical device scope for wiring exports', () => {
  let directory: string, database: Sequelize, writer: WiringWriter, app: express.Express;
  const prefix = '/api/v2/projects/1/wiring/export/preview', auth = 'Bearer engineer';
  beforeEach(async () => { directory = fs.mkdtempSync(path.join(os.tmpdir(), 'asuopt-wire-export-')); database = await engineeringFixture(path.join(directory, 'db.sqlite')); writer = new WiringWriter(database); const uploads = path.join(directory, 'uploads'); fs.mkdirSync(uploads); app = express(); app.use(express.json()); app.use(attachRequestContext); app.use('/api/v2/projects', createProjectV2Router(database, uploads)); app.use(errorHandler); });
  afterEach(async () => { await database.close(); fs.rmSync(directory, { recursive: true, force: true }); });
  const cable = (label: string) => writer.createCable(1, { requestKey: randomUUID(), content: { label, manufacturer: null, article: null, description: null, lengthM: null, lengthSource: null }, cores: [{ label: '01', kind: 'core', color: null, sectionMm2: null, description: null }] }, 1);
  const workbook = async (scope: object) => {
    const response = await request(app).post('/api/v2/projects/1/wiring/export').set('Authorization', auth).send({ scope }).buffer(true).parse((res: AgentResponse, callback: (error: Error | null, body?: Buffer) => void) => {
      const chunks: Buffer[] = []; res.on('data', (chunk: Buffer) => chunks.push(chunk)); res.on('end', () => callback(null, Buffer.concat(chunks))); res.on('error', callback);
    }).expect(200);
    expect(response.headers['content-type']).toMatch(/spreadsheetml.sheet/); expect(response.headers['content-disposition']).toMatch(/attachment/); expect(response.headers['cache-control']).toBe('private, no-store');
    const book = new ExcelJS.Workbook(); await book.xlsx.load(response.body); return book;
  };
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
    const book = await workbook({ mode: 'selected', deviceIds: [101] });
    expect(book.getWorksheet('Кабельный журнал')!.rowCount).toBe(3); expect(book.getWorksheet('Соединения')!.rowCount).toBe(3);
    expect(book.getWorksheet('Цепи')!.rowCount).toBe(5); // Each shared connection is physical once and belongs to two circuits.
    const all = await request(app).post(prefix).set('Authorization', auth).send({ scope: { mode: 'all' } }).expect(200); expect(all.body.cables).toBe(3);
  });
  test('empty filter returns empty preview; selected foreign IDs reject instead of expanding to all', async () => {
    await cable('001-К1');
    const empty = await request(app).post(prefix).set('Authorization', auth).send({ scope: { mode: 'filter', filter: { q: 'not present anywhere' } } }).expect(200); expect(empty.body).toMatchObject({ devices: 0, cables: 0, connections: 0 });
    const foreign = await request(app).post(prefix).set('Authorization', auth).send({ scope: { mode: 'selected', deviceIds: [999999] } }).expect(404); expect(foreign.body.error.code).toBe('EXPORT_DEVICE_NOT_FOUND');
    await request(app).post(prefix).set('Authorization', auth).send({ scope: { mode: 'selected', deviceIds: [] } }).expect(400);
    await request(app).post(prefix).send({ scope: { mode: 'all' } }).expect(401);
  });
  test('XLSX retains leading zeros, typed zero, unknown lengths and one row per physical cable without writes', async () => {
    const unknown = await cable('0001-Кабель'), zero = await cable('0002-Кабель');
    await writer.updateCable(1, zero.id, { requestKey: randomUUID(), expectedUpdatedAt: zero.updatedAt, changes: { lengthM: 0, description: '=HYPERLINK("https://example.invalid")' } }, 1);
    const before = await database.query('SELECT * FROM wire_cables ORDER BY id', { type: QueryTypes.SELECT }), book = await workbook({ mode: 'all' }), journal = book.getWorksheet('Кабельный журнал')!;
    expect(journal.rowCount).toBe(3);
    const header = journal.getRow(1).values as string[], column = (label: string) => header.indexOf(label), rows = [journal.getRow(2), journal.getRow(3)], first = rows.find(row => row.getCell(column('ID кабеля')).value === unknown.id)!, second = rows.find(row => row.getCell(column('ID кабеля')).value === zero.id)!;
    expect(first.getCell(column('Кабель')).value).toBe('0001-Кабель'); expect(first.getCell(column('Кабель')).numFmt).toBe('@');
    expect(first.getCell(column('Длина, м')).value).toBeNull(); expect(second.getCell(column('Длина, м')).value).toBe(0);
    expect(second.getCell(column('Описание')).value).toBe('=HYPERLINK("https://example.invalid")');
    expect(book.getWorksheet('Проводники')!.rowCount).toBe(3);
    expect(book.worksheets.every(sheet => sheet.views[0]?.state === 'frozen' && sheet.autoFilter)).toBe(true);
    expect(await database.query('SELECT * FROM wire_cables ORDER BY id', { type: QueryTypes.SELECT })).toEqual(before);
  });
  test('XLSX exposes unknown endpoint and outside-scope use of another core in the same cable', async () => {
    const item = await cable('001-К1'), extra = await writer.createCore(1, item.id, { requestKey: randomUUID(), content: { label: '02', kind: 'screen', color: null, sectionMm2: null, description: null } }, 1);
    const point = await writer.createPoint(1, { requestKey: randomUUID(), content: { kind: 'device', deviceId: 101, label: '01', description: null } }, 1), [core] = await database.query<{ id: string }>("SELECT id FROM wire_cores WHERE cable_id=:id AND label='01'", { replacements: { id: item.id }, type: QueryTypes.SELECT });
    await writer.createConnection(1, { requestKey: randomUUID(), content: { kind: 'core', coreId: core.id, fromPointId: point.id, toPointId: null, description: null, sharing: { kind: 'exclusive' } } }, 1);
    const outside = await writer.createConnection(1, { requestKey: randomUUID(), content: { kind: 'core', coreId: extra.id, fromPointId: null, toPointId: null, description: null, sharing: { kind: 'exclusive' } } }, 1), book = await workbook({ mode: 'selected', deviceIds: [101] }), conductors = book.getWorksheet('Проводники')!, headers = conductors.getRow(1).values as string[];
    const row = [conductors.getRow(2), conductors.getRow(3)].find(row => row.getCell(headers.indexOf('ID проводника')).value === extra.id)!;
    expect(row.getCell(headers.indexOf('ID соединения')).value).toBe(outside.id); expect(row.getCell(headers.indexOf('Область соединения')).value).toBe('Вне выбранной области');
    const connections = book.getWorksheet('Соединения')!, connectionHeaders = connections.getRow(1).values as string[];
    expect(connections.rowCount).toBe(2); expect(connections.getRow(2).getCell(connectionHeaders.indexOf('Конец')).value).toBe('Не задан');
    expect(book.getWorksheet('Кабельный журнал')!.rowCount).toBe(2);
  });
  test('generation stays authenticated, project scoped, strict, current and read only for archived projects', async () => {
    const own = await cable('0001-К1');
    await writer.createCable(2, { requestKey: randomUUID(), content: { label: 'Чужой проект', manufacturer: null, article: null, description: null, lengthM: null, lengthSource: null }, cores: [] }, 1);
    await request(app).post('/api/v2/projects/1/wiring/export').send({ scope: { mode: 'all' } }).expect(401);
    await request(app).post('/api/v2/projects/1/wiring/export').set('Authorization', auth).send({ scope: { mode: 'all' }, projectId: 2 }).expect(400);
    await request(app).post('/api/v2/projects/999/wiring/export').set('Authorization', auth).send({ scope: { mode: 'all' } }).expect(404);
    await request(app).post('/api/v2/projects/1/wiring/export').set('Authorization', auth).send({ scope: { mode: 'selected', deviceIds: [999999] } }).expect(404);
    await writer.updateCable(1, own.id, { requestKey: randomUUID(), expectedUpdatedAt: own.updatedAt, changes: { label: '0002-Актуальный' } }, 1);
    await database.query("UPDATE projects SET status='archived' WHERE id=1");
    const tables = ['projects', 'device_references', 'device_signals', 'signal_instances', 'io_assignments', 'engineering_operation_results', 'wire_cables', 'wire_cores', 'wire_points', 'wire_strips', 'wire_connections', 'wire_circuits', 'wire_circuit_connections', 'wire_circuit_instances', 'wire_audit_events'];
    const snapshot = () => Promise.all(tables.map(table => database.query(`SELECT * FROM ${table} ORDER BY rowid`, { type: QueryTypes.SELECT })));
    const before = await snapshot(), book = await workbook({ mode: 'all' });
    expect(book.worksheets).toHaveLength(8); expect(book.getWorksheet('Кабельный журнал')!.rowCount).toBe(2);
    expect(book.getWorksheet('Кабельный журнал')!.getCell('B2').value).toBe('0002-Актуальный');
    const empty = await workbook({ mode: 'filter', filter: { q: 'not present anywhere' } });
    expect(empty.getWorksheet('Кабельный журнал')!.rowCount).toBe(1); expect(empty.getWorksheet('Соединения')!.rowCount).toBe(1);
    expect(await snapshot()).toEqual(before);
  });
  test('excessive circuit memberships reject explicitly before building an oversized worksheet', async () => {
    await database.query("WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<500) INSERT INTO wire_connections(id,project_id,kind,label,sharing_kind,sharing_reason,created_by,created_at,updated_at) SELECT printf('00000000-0000-4000-8000-%012d',i),1,'jumper','J'||i,'shared','Общий проводник',1,'stamp','stamp' FROM n");
    await database.query("WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<101) INSERT INTO wire_circuits(id,project_id,label,kind,created_by,created_at,updated_at) SELECT printf('10000000-0000-4000-8000-%012d',i),1,'C'||i,'power',1,'stamp','stamp' FROM n");
    await database.query('INSERT INTO wire_circuit_connections(project_id,circuit_id,connection_id) SELECT 1,r.id,c.id FROM wire_circuits r CROSS JOIN wire_connections c WHERE r.project_id=1 AND c.project_id=1');
    expect(await database.query('SELECT COUNT(*) total FROM wire_circuit_connections', { type: QueryTypes.SELECT })).toEqual([{ total: 50500 }]);
    const result = await request(app).post('/api/v2/projects/1/wiring/export').set('Authorization', auth).send({ scope: { mode: 'all' } }).expect(422);
    expect(result.body.error.code).toBe('WIRING_EXPORT_TOO_LARGE');
    const preview = await request(app).post(prefix).set('Authorization', auth).send({ scope: { mode: 'all' } }).expect(422);
    expect(preview.body.error.code).toBe('WIRING_EXPORT_TOO_LARGE');
  });
});
