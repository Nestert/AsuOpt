import express from 'express';
import request from 'supertest';
import ExcelJS from 'exceljs';
import { randomUUID } from 'crypto';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { QueryTypes, type Sequelize } from 'sequelize';
import type { Response as AgentResponse } from 'superagent';
import { engineeringFixture } from './fixtures/engineering';
import { attachRequestContext } from '../src/middleware/requestContext';
import { createProjectV2Router } from '../src/routes/projectV2Routes';
import { errorHandler } from '../src/middleware/errorHandler';
import { ProjectDeviceWriter } from '../src/services/ProjectDeviceWriter';
import { IoPlacementStructure } from '../src/services/IoPlacementStructure';
import { WiringWriter } from '../src/services/WiringWriter';

jest.mock('../src/middleware/auth', () => ({
  authenticateToken: (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.headers.authorization !== 'Bearer bom-test') { res.sendStatus(401); return; }
    req.user = { id: 1, role: 'user', username: 'Инженер', email: 'test@invalid.test' };
    next();
  },
}));

describe('project BOM from recorded engineering data', () => {
  let directory: string, db: Sequelize, app: express.Express;
  const auth = 'Bearer bom-test', url = '/api/v2/projects/1/bom';
  const get = (pathname = url) => request(app).get(pathname).set('Authorization', auth);
  beforeEach(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'asuopt-bom-'));
    db = await engineeringFixture(path.join(directory, 'db.sqlite'));
    const uploads = path.join(directory, 'uploads');
    await fs.mkdir(uploads);
    app = express(); app.use(express.json(), attachRequestContext);
    app.use('/api/v2/projects', createProjectV2Router(db, uploads), errorHandler);
  });
  afterEach(async () => { await db.close(); await fs.rm(directory, { recursive: true, force: true }); });

  test('groups actual articles and variants, preserves source positions and refuses unknown grouping', async () => {
    const devices = new ProjectDeviceWriter(db);
    const add = (position: string, ex: string, manufacturer: string | null, project = 1) => devices.create(project, {
      device: { posDesignation: position, deviceType: 'Преобразователь', dataCategory: 'kip' },
      kip: { manufacturer, article: '0007', exVersion: ex, scale: '0–100' },
    });
    await add('01', 'Ex d', 'Завод');
    await add('02', 'Ex d', 'Завод');
    await add('03', 'Ex ia', 'Завод');
    await add('04', 'Ex d', null);
    await add('05', 'Ex d', null);
    await add('ЧУЖОЙ', 'Ex d', 'Завод', 2);
    const reply = await get().expect(200).expect('Cache-Control', 'private, no-store');
    const rows = reply.body.items.filter((item: { article: string }) => item.article === '0007');
    expect(rows).toHaveLength(4);
    expect(rows).toContainEqual(expect.objectContaining({
      kind: 'device', manufacturer: 'Завод', execution: expect.stringContaining('Ex d'), quantity: 2,
      sources: [expect.objectContaining({ designation: '01' }), expect.objectContaining({ designation: '02' })],
    }));
    expect(rows.filter((item: { manufacturer: unknown }) => item.manufacturer === null)).toHaveLength(2);
    expect(JSON.stringify(reply.body)).not.toContain('ЧУЖОЙ');
    const q = await get(url + '?q=02&limit=1').expect(200);
    expect(q.body).toMatchObject({ total: 1, offset: 0, limit: 1, items: [{ quantity: 2 }] });
    await get(url + '?projectId=2').expect(400);
    await request(app).get(url).expect(401);
    await get('/api/v2/projects/999999/bom').expect(404);
  });

  test('reads installed hardware and measures physical cable once; XLSX keeps unknown quantity and assumptions', async () => {
    const io = new IoPlacementStructure(db), wiring = new WiringWriter(db);
    const cabinet = await io.createCabinet(1, { name: 'ШУ-01', location: null, description: null }, 1);
    const controller = await io.createController(1, { cabinetId: cabinet.id, name: 'ПЛК-01', model: '001-CPU', description: null }, 1);
    const station = await io.createStation(1, { cabinetId: cabinet.id, controllerId: controller.id, name: 'Станция-01', model: null, slots: [{ label: '01', acceptedFamilies: ['Серия 1'] }] }, 1);
    const definition = await io.createDefinition(1, { name: 'AI модуль', manufacturer: 'ПЛК завод', article: '0008', family: 'Серия 1', occupiedSlots: 1, channels: [{ label: '1', modes: [{ key: 'AI', ioType: 'AI', interfaces: { kind: 'unrestricted' } }] }], source: null }, 1);
    const slots = await io.slots(1, station.id);
    const install = { name: 'AI-01', definitionVersionId: definition.version.id, slotIds: [slots.items[0].id] };
    const preview = await io.previewInstall(1, install);
    await io.install(1, { ...install, previewToken: preview.previewToken, requestKey: randomUUID() }, 1);
    const cable = (label: string, lengthM: number | null) => wiring.createCable(1, { requestKey: randomUUID(), content: {
      label, manufacturer: 'Кабельный завод', article: '0001', description: null, lengthM, lengthSource: lengthM === null ? null : 'По обмеру',
    }, cores: [{ label: '01', kind: 'core', sectionMm2: 1.5, description: null, color: null }] }, 1);
    const physical = await cable('К-01', 12.25);
    await cable('К-02', null);
    const strip = await wiring.createStrip(1, { requestKey: randomUUID(), content: { label: 'XT1', cabinetId: cabinet.id, location: null, description: null } }, 1);
    const terminal = await wiring.createPoint(1, { requestKey: randomUUID(), content: { kind: 'terminal', stripId: strip.id, label: '01', description: null } }, 1);
    const [core] = await db.query<{ id: string }>('SELECT id FROM wire_cores WHERE cable_id=:id', { type: QueryTypes.SELECT, replacements: { id: physical.id } });
    const shared = await wiring.createConnection(1, { requestKey: randomUUID(), content: {
      kind: 'core', coreId: core.id, fromPointId: terminal.id, toPointId: null, sharing: { kind: 'shared', reason: 'Две цепи, один физический кабель' }, description: null,
    } }, 1);
    for (const label of ['Цепь 01', 'Цепь 02']) await wiring.createCircuit(1, { requestKey: randomUUID(), content: {
      label, kind: 'signal', description: null, instanceIds: [], connectionIds: [shared.id],
    } }, 1);
    const result = await get().expect(200);
    expect(result.body.items).toContainEqual(expect.objectContaining({ kind: 'cabinet', identified: false, quantity: 1 }));
    expect(result.body.items).toContainEqual(expect.objectContaining({ kind: 'terminal', quantity: 1, identified: false, sources: [expect.objectContaining({ designation: 'XT1 / 01' })] }));
    expect(result.body.items).toContainEqual(expect.objectContaining({ kind: 'module', article: '0008', quantity: 1, identified: true, sources: [expect.objectContaining({ designation: expect.stringContaining('AI-01') })] }));
    expect(result.body.items).toContainEqual(expect.objectContaining({
      kind: 'cable', article: '0001', unit: 'm', quantity: null, knownQuantity: 12.25, incompleteSources: 1,
      sources: [expect.objectContaining({ id: physical.id, quantity: 12.25, quantityBasis: 'По обмеру' }), expect.objectContaining({ designation: 'К-02', quantity: null })],
    }));
    await db.query("UPDATE projects SET status='archived' WHERE id=1");
    const file = await get(url + '/export').buffer(true).parse((res: AgentResponse, callback: (error: Error | null, body?: Buffer) => void) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => callback(null, Buffer.concat(chunks)));
      res.on('error', callback);
    }).expect(200).expect('Content-Type', /spreadsheetml/).expect('Cache-Control', 'private, no-store');
    const book = new ExcelJS.Workbook(); await book.xlsx.load(file.body);
    expect(book.worksheets.map(sheet => sheet.name)).toEqual(['Спецификация', 'Исходные позиции', 'Предпосылки']);
    const sheet = book.getWorksheet('Спецификация')!;
    const columns = sheet.getRow(1).values as string[];
    const row = sheet.getRows(2, sheet.rowCount - 1)?.find(item => item.getCell(columns.indexOf('Артикул')).value === '0001');
    expect(row?.getCell(columns.indexOf('Артикул')).value).toBe('0001');
    expect(row?.getCell(columns.indexOf('Количество')).value).toBeNull();
    expect(row?.getCell(columns.indexOf('Известное количество')).value).toBe(12.25);
    expect(book.getWorksheet('Предпосылки')?.getSheetValues().flat().join(' ')).toContain('Неизвестная длина');
  });

  test('calculates and compares price variants against one current project BOM', async () => {
    const dbWriter = new ProjectDeviceWriter(db);
    for (const [projectId, article] of [[1, '0041'], [2, '0042']] as const) {
      await dbWriter.create(projectId, { device: { posDesignation: 'Замена', deviceType: 'Датчик', dataCategory: 'kip' },
        kip: { manufacturer: 'Поставщик', article } });
    }
    const item = (await get().expect(200)).body.items.find((row: { article: string }) => row.article === '0041');
    const foreign = (await get('/api/v2/projects/2/bom').expect(200)).body.items.find((row: { article: string }) => row.article === '0042');
    const price = { unitMinor: 31500, currency: 'RUB', vat: 'excluded', date: '2026-11-18', source: 'КП 0009', conditions: 'Самовывоз' };
    const variant = { name: 'Базовая схема', materials: [{ key: item.key, price, reserveBasisPoints: 500, roundWhole: true }], extras: [], labor: [] };
    const post = (suffix: string, data: object) => request(app).post(url + suffix).set('Authorization', auth).send(data);
    const selection = await post('/materials/lookup', { keys: [item.key, foreign.key, item.key] }).expect(200);
    expect(selection.body).toEqual({ items: [{ key: item.key, name: 'Датчик', article: '0041', execution: item.execution }] });
    await post('/materials/lookup', { keys: ['bad-key'] }).expect(400);
    await request(app).post(url + '/materials/lookup').send({ keys: [item.key] }).expect(401);
    const estimate = await post('/estimate', variant).expect(200).expect('Cache-Control', 'private, no-store');
    expect(estimate.body.lines).toContainEqual(expect.objectContaining({ key: item.key, article: '0041', execution: item.execution }));
    expect(estimate.body).toMatchObject({ complete: false, subtotals: [{ currency: 'RUB', vat: 'excluded', knownAmountMinor: '63000' }] });
    const changed = { ...variant, materials: [], excludedMaterials: [item.key],
      extras: [{ id: 'new-item', name: 'Альтернативный датчик', quantity: 1, price: { ...price, unitMinor: 42000 } }] };
    const compare = await post('/estimate/compare', { before: variant, after: changed }).expect(200);
    expect(compare.body.difference.lines).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: item.key, kind: 'materials', change: 'removed' }),
      expect.objectContaining({ key: 'new-item', kind: 'extra', change: 'added' }),
    ]));
    await post('/estimate', { ...variant, materials: [{ ...variant.materials[0], key: foreign.key }] }).expect(404);
    await post('/estimate', { ...variant, materials: [{ ...variant.materials[0], price: { ...price, date: '2026-02-30' } }] }).expect(400);
    const exported = await post('/estimate/export', variant).buffer(true).parse((res: AgentResponse, callback: (error: Error | null, body?: Buffer) => void) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => callback(null, Buffer.concat(chunks)));
      res.on('error', callback);
    }).expect(200);
    const book = new ExcelJS.Workbook(); await book.xlsx.load(exported.body);
    const cells = book.getWorksheet('Расчёт')?.getSheetValues().flat();
    expect(cells).toEqual(expect.arrayContaining(['КП 0009', 'Самовывоз', '2026-11-18', 'Без НДС', '31500']));
    expect(book.getWorksheet('Предпосылки')?.getSheetValues().flat().join(' ')).toContain('Известная часть');
  });

});
