import request from 'supertest';
import express from 'express';
import ExcelJS from 'exceljs';
import { Project } from '../src/models/Project';
import { Device } from '../src/models/Device';
import { DeviceReference } from '../src/models/DeviceReference';
import { Signal } from '../src/models/Signal';
import { DeviceSignal } from '../src/models/DeviceSignal';
import { Kip } from '../src/models/Kip';
import { ImportService } from '../src/services/ImportService';
import signals from '../src/routes/signalRoutes';
import summary from '../src/routes/deviceTypeSignalRoutes';
import exportsRouter from '../src/routes/exportRoutes';
import references from '../src/routes/deviceReferenceRoutes';
import devices from '../src/routes/deviceRoutes';
import projects from '../src/routes/projectRoutes';
import imports from '../src/routes/importRoutes';
import database from '../src/routes/databaseRoutes';

jest.mock('../src/middleware/auth', () => ({
  authenticateToken: (_req, _res, next) => next(),
  requireAdmin: (_req, _res, next) => next(),
}));

const app = express();
app.use(express.json());
app.use('/signals', signals);
app.use('/types', summary);
app.use('/exports', exportsRouter);
app.use('/projects', projects);
app.use('/references', references);
app.use('/devices', devices);
app.use('/database', database);
app.use('/import', imports);
const api = request(app);
const create = (projectId: number, name: string) => api.post('/signals')
  .send({ projectId, name, type: 'AI', category: 'pressure' }).expect(201);
const device = (projectId: number, id: number) => Device.create({
  id, projectId, systemCode: 'sys', equipmentCode: 'E', lineNumber: 'L', cabinetName: 'C',
  deviceDesignation: 'PT', deviceType: 'pressure', description: '',
});
const assign = (count: number) => api.post('/signals/assign').send({ projectId: 2, deviceId: 7, signalId: 2, count });

beforeEach(async () => {
  await Project.create({ id: 2, name: 'Second', code: 'TWO', status: 'active' });
  await DeviceReference.create({ id: 7, projectId: 2, posDesignation: 'PT', deviceType: 'pressure', plcType: 'PLC2' });
  await DeviceReference.create({ id: 21, projectId: 1, posDesignation: 'PT', deviceType: 'pressure', plcType: 'PLC1' });
  await device(1, 7);
  await device(2, 21);
  await create(1, 'foreign');
  await create(2, 'own');
});

it('rejects omitted or conflicting projects instead of operating globally', async () => {
  await api.get('/signals').expect(400);
  await api.post('/signals?projectId=1').send({ projectId: 2, name: 'test', type: 'AI' }).expect(400);
  await api.delete('/signals/clear').expect(400);
  await api.post('/exports/signals/pdf').send({ columns: ['type'] }).expect(400);
  expect(await Signal.count()).toBe(2);
});

it('scopes duplicates, paged catalog, type filter, edits and deletes', async () => {
  await create(2, 'foreign');
  const paged = await api.get('/signals?projectId=2&limit=10&filterByProject=false').expect(200);
  expect(paged.body.total).toBe(2);
  expect((await api.get('/signals/type/AI?projectId=1')).body).toEqual([expect.objectContaining({ id: 1 })]);
  await api.put('/signals/1?projectId=2').send({ name: 'bad' }).expect(404);
  await api.delete('/signals/1?projectId=2').expect(404);
  await api.delete('/signals/clear?projectId=2').expect(200);
  expect((await Signal.findAll()).map(row => row.name)).toEqual(['foreign']);
});

it('uses reference IDs on the wire and device IDs in storage across CRUD and summaries', async () => {
  await assign(4).expect(200);
  await assign(9).expect(200);
  expect((await DeviceSignal.findAll()).map(row => row.toJSON())).toEqual([
    expect.objectContaining({ deviceId: 21, projectId: 2, signalId: 2, count: 9 }),
  ]);
  expect((await api.get('/signals/device/7?projectId=2')).body).toEqual([
    expect.objectContaining({ deviceId: 7, count: 9 }),
  ]);
  await api.get('/signals/device/7?projectId=1').expect(404);
  expect((await api.get('/signals/device/21?projectId=1')).body).toEqual([]);
  expect((await api.get('/signals/summary?projectId=2')).body).toEqual([{ type: 'AI', totalCount: 9 }]);
  expect((await api.get('/types/summary?projectId=2')).body.summary.totalAI).toBe(9);
  expect((await api.get('/signals?projectId=1&filterByProject=true')).body).toEqual([]);
  await api.delete('/signals/device/7/signal/2?projectId=1').expect(404);
  await api.delete('/signals/device/7/signal/2?projectId=2').expect(200);
  expect((await Signal.findByPk(2)).totalCount).toBe(0);
});

it('rejects a foreign signal before materializing a device, allocates its own ID on valid assign', async () => {
  await Device.destroy({ where: { id: 21 } });
  await api.post('/signals/assign').send({ projectId: 2, deviceId: 7, signalId: 1, count: 1 }).expect(404);
  expect(await Device.count()).toBe(1);
  await assign(3).expect(200);
  const added = await Device.findOne({ where: { projectId: 2 } });
  expect(added.deviceDesignation).toBe('PT');
  expect((await DeviceSignal.findOne()).deviceId).toBe(added.id);
});

it('diagnoses ambiguous legacy matches and refuses to modify them', async () => {
  await assign(4).expect(200);
  await device(2, 22);
  await assign(5).expect(409);
  await api.delete('/signals/device/7/signal/2?projectId=2').expect(409);
  expect((await api.get('/signals/summary?projectId=2')).body).toEqual([]);
  const report = await api.get('/signals/diagnostics?projectId=2').expect(200);
  expect(report.body).toEqual([expect.objectContaining({ reason: 'ambiguous_device', deviceId: 21 })]);
  expect((await DeviceSignal.findOne()).count).toBe(4);
});

it('exports just the requested project and resolves its PLC by designation', async () => {
  await assign(4).expect(200);
  await api.post('/signals/assign').send({ projectId: 1, deviceId: 21, signalId: 1, count: 1 }).expect(200);
  const result = await api.post('/exports/signals?projectId=2').send({ columns: ['name', 'count'], include_plc: true })
    .buffer(true).parse((res, done) => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => done(null, Buffer.concat(chunks)));
    }).expect(200);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(result.body);
  expect(workbook.worksheets[0].rowCount).toBe(2);
  expect((workbook.worksheets[0].getRow(2).values as string[]).slice(1)).toEqual(['own', 4, 'PLC2']);
});

it('scopes both auto-assignment paths and preserves manually entered counts', async () => {
  await Kip.create({ deviceReferenceId: 7, projectId: 2, connectionScheme: 'pressure' });
  expect((await ImportService.assignSignalsToAllDeviceTypes(2)).count).toBe(1);
  await assign(6).expect(200);
  expect((await ImportService.assignSignalsToDevicesByType('pressure', 2)).count).toBe(0);
  expect((await Signal.findByPk(2)).totalCount).toBe(6);
  expect((await DeviceSignal.findOne()).deviceId).toBe(21);
  await api.delete('/database/tables/device_signals?projectId=1').expect(200);
  expect(await DeviceSignal.count()).toBe(1);
});

it('remaps copied assignments to new independent project records', async () => {
  await assign(4).expect(200);
  const copy = await api.post('/projects/2/copy').send({ name: 'Copy', code: 'COPIED' }).expect(201);
  const projectId = copy.body.id;
  const ref = await DeviceReference.findOne({ where: { projectId } });
  expect(ref).toBeTruthy();
  const list = await api.get('/signals/device/' + ref.id).query({ projectId }).expect(200);
  expect(list.body[0].count).toBe(4);
  expect(list.body[0].signalId).not.toBe(2);
  await api.delete('/signals/clear').query({ projectId }).expect(200);
  expect((await Signal.findByPk(2)).totalCount).toBe(4);
});

it('ignores a misfiled legacy assignment and blocks cascade deletion across projects', async () => {
  await assign(4).expect(200);
  await DeviceSignal.sequelize.query('UPDATE device_signals SET project_id=1');
  expect((await api.get('/signals/summary?projectId=2')).body).toEqual([]);
  expect((await api.get('/signals/summary?projectId=1')).body).toEqual([]);
  await api.delete('/signals/2?projectId=2').expect(409);
  expect(await DeviceSignal.count()).toBe(1);
});

it('blocks reference and device removal while there are assignments', async () => {
  await assign(4).expect(200);
  await api.delete('/references/7?projectId=2').expect(409);
  await api.delete('/devices/21?projectId=2').expect(409);
  await api.delete('/devices/clear?projectId=2').expect(409);
  await api.delete('/database/tables/devices?projectId=2').expect(409);
  await api.delete('/references/clear?projectId=1').expect(200);
  expect((await api.get('/signals/device/7?projectId=2')).body[0].count).toBe(4);
});

it('rejects copying a project with unresolved assignments and leaves no empty copy', async () => {
  await assign(4).expect(200);
  await DeviceReference.destroy({ where: { id: 7 } });
  const report = await api.get('/signals/diagnostics?projectId=2').expect(200);
  expect(report.body[0].reason).toBe('missing_reference');
  await api.post('/projects/2/copy').send({ name: 'Copy', code: 'COPIED' }).expect(409);
  expect(await Project.count()).toBe(2);
});

it('records project ownership of new KIP/ZRA details even when body tries another project', async () => {
  for (const kind of ['kip', 'zra']) {
    const result = await api.post('/references').send({
      dataType: kind, reference: { projectId: 2, deviceType: 'pressure', posDesignation: kind },
      [kind]: { projectId: 1, plc: 'PLC2' },
    }).expect(201);
    expect(result.body[kind].projectId).toBe(2);
  }
});

it('prevents reidentifying assigned devices through single or batch updates', async () => {
  await assign(4).expect(200);
  await api.put('/references/7?projectId=2').send({ posDesignation: 'CHANGED' }).expect(409);
  await api.put('/references/batch?projectId=2').send({ ids: [7], updates: { projectId: 1 } }).expect(409);
  await api.put('/devices/21?projectId=2').send({ deviceDesignation: 'CHANGED' }).expect(409);
  expect((await api.get('/signals/device/7?projectId=2')).body[0].count).toBe(4);
});

it('rejects mixed device selections before reading or changing any record', async () => {
  const mixed = { ids: [7, 21], updates: { deviceType: 'changed' } };
  await api.put('/references/batch?projectId=2').send(mixed).expect(404);
  await api.post('/references/by-ids?projectId=2').send(mixed).expect(404);
  expect(await DeviceReference.count({ where: { deviceType: 'pressure' } })).toBe(2);
  await Kip.create({ projectId: 2, deviceReferenceId: 7 });
  await api.put('/references/batch?projectId=2').send({
    ...mixed, ids: [7], kipUpdates: { plc: 'P2' },
  }).expect(200);
  const list = await api.post('/references/by-ids?projectId=2').send({ ids: [7] }).expect(200);
  expect(list.body[0].reference.deviceType).toBe('changed');
  expect(list.body[0].kip.plc).toBe('P2');
  expect((await DeviceReference.findByPk(21)).deviceType).toBe('pressure');
});

it.each(['kip', 'zra'])('passes the selected project through both %s import routes', async type => {
  const method = type === 'kip' ? 'importKipFromCsv' : 'importZraFromCsv';
  const spy = jest.spyOn(ImportService, method).mockResolvedValue({ success: true, message: 'ok' });
  try {
    await api.post('/import/temp?projectId=2').send({ fileName: 'example.csv', type }).expect(200);
    expect(spy.mock.calls[0][1]).toBe(2);
    await api.post('/import/' + type).send({ tempFileName: 'example.csv' }).expect(400);
    await api.post('/import/' + type + '?projectId=2').send({ tempFileName: 'example.csv' }).expect(200);
    expect(spy.mock.calls[1][1]).toBe(2);
  } finally {
    spy.mockRestore();
  }
});
