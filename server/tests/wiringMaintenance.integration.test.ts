import express from 'express';
import request from 'supertest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';
import { QueryTypes, Sequelize } from 'sequelize';
import { engineeringFixture } from './fixtures/engineering';
import { createMaintenanceRouter } from '../src/routes/maintenanceRoutes';
import { attachRequestContext } from '../src/middleware/requestContext';
import { errorHandler } from '../src/middleware/errorHandler';
import { WiringWriter } from '../src/services/WiringWriter';
import { SignalInstances } from '../src/services/SignalInstances';
import { IoPlacementStructure } from '../src/services/IoPlacementStructure';
import { IoPlacementChannels } from '../src/services/IoPlacementChannels';
import { channelListSchema } from '../src/contracts/ioPlacement';

jest.mock('../src/middleware/auth', () => ({ ...jest.requireActual('../src/middleware/auth'), authenticateToken: (req: express.Request, res: express.Response, next: express.NextFunction) => { const role = req.headers.authorization?.replace('Bearer ', ''); if (role === 'admin' || role === 'user') { req.user = { id: 1, role, username: role, email: 'test@example.test' }; next(); } else res.status(401).end(); } }));
describe('administrative wiring cleanup and complete project deletion', () => {
  let directory: string, root: string, database: Sequelize, writer: WiringWriter, app: express.Express;
  const prefix = '/api/v2/admin', headers = 'Bearer admin', tables = ['wire_cables', 'wire_cores', 'wire_strips', 'wire_points', 'wire_connections', 'wire_circuits', 'wire_circuit_connections', 'wire_circuit_instances'];
  const rows = (sql: string) => database.query(sql, { type: QueryTypes.SELECT });
  beforeEach(async () => { directory = fs.mkdtempSync(path.join(os.tmpdir(), 'asuopt-wire-maint-')); database = await engineeringFixture(path.join(directory, 'db.sqlite')); writer = new WiringWriter(database); root = path.join(directory, 'uploads'); fs.mkdirSync(path.join(root, 'documents/5'), { recursive: true }); for (const version of [1, 2]) fs.writeFileSync(path.join(root, `documents/5/v${version}.pdf`), 'synthetic ' + version); app = express(); app.use(express.json(), attachRequestContext); app.use(prefix, createMaintenanceRouter(database, root)); app.use(errorHandler); });
  afterEach(async () => { await database.close(); fs.rmSync(directory, { recursive: true, force: true }); });
  const populate = async () => {
    const signal = new SignalInstances(database), input = { deviceId: 101, signalId: 11, count: 1, nature: 'logical' as const }, review = await signal.preview(1, input), instance = (await signal.detail(1, { ...input, previewToken: review.previewToken, requestKey: randomUUID() }, 1)).instanceIds[0];
    const cable = await writer.createCable(1, { requestKey: randomUUID(), content: { label: '0001-К1', manufacturer: null, article: null, lengthM: null, lengthSource: null, description: null }, cores: [{ label: '01', kind: 'core', color: null, sectionMm2: null, description: null }] }, 1), core = (await writer.reader.list(1, 'core', { q: '', limit: 25, offset: 0 }, cable.id)).items[0];
    const strip = await writer.createStrip(1, { requestKey: randomUUID(), content: { label: '0001-XT', cabinetId: null, location: null, description: null } }, 1), point = await writer.createPoint(1, { requestKey: randomUUID(), content: { kind: 'device', deviceId: 101, label: '01', description: null } }, 1), terminal = await writer.createPoint(1, { requestKey: randomUUID(), content: { kind: 'terminal', stripId: strip.id, label: '001', description: null } }, 1), connection = await writer.createConnection(1, { requestKey: randomUUID(), content: { kind: 'core', coreId: core.id, fromPointId: point.id, toPointId: terminal.id, sharing: { kind: 'shared', reason: 'Общий проводник' }, description: null } }, 1);
    for (const label of ['0001', '0002']) await writer.createCircuit(1, { requestKey: randomUUID(), content: { label, kind: 'power', instanceIds: [instance], connectionIds: [connection.id], description: null } }, 1);
    await writer.createCable(2, { requestKey: randomUUID(), content: { label: '0001-К1', manufacturer: null, article: null, lengthM: 0, lengthSource: null, description: null }, cores: [] }, 1);
    return { cable, instance };
  };
  const preview = (action: string, projectId = 1) => request(app).post(prefix + '/preview').set('Authorization', headers).send({ action, projectId });
  const apply = (scope: object, checked: { previewToken: string; confirmation: string }, requestKey = randomUUID()) => request(app).post(prefix + '/apply').set('Authorization', headers).send({ scope, ...checked, requestKey });
  test('wiring-only cleanup preserves owners, quantities, files and history, removes all physical dependencies and replays', async () => {
    await populate();
    const ownerTables = ['projects', 'device_references', 'device_signals', 'signal_instances', 'device_signal_overrides', 'io_cabinets', 'io_assignments', 'documents', 'document_versions'], before = await Promise.all(ownerTables.map(table => rows('SELECT * FROM ' + table + ' ORDER BY rowid'))), auditBefore = await rows('SELECT * FROM wire_audit_events ORDER BY id');
    const scope = { action: 'project_wiring', projectId: 1 }, checked = (await preview(scope.action).expect(200)).body;
    expect(checked.counts).toEqual({ wire_cables: 1, wire_cores: 1, wire_strips: 1, wire_points: 2, wire_connections: 1, wire_circuits: 2, wire_circuit_connections: 2, wire_circuit_instances: 2 });
    const key = randomUUID(), result = await apply(scope, { previewToken: checked.previewToken, confirmation: checked.confirmation }, key).expect(200);
    expect(result.body.cleanupPending).toBe(false); expect((await apply(scope, { previewToken: checked.previewToken, confirmation: checked.confirmation }, key).expect(200)).body).toEqual(result.body);
    for (const table of tables) expect(await rows('SELECT * FROM ' + table + ' WHERE project_id=1')).toEqual([]);
    for (let index = 0; index < ownerTables.length; index++) expect(await rows('SELECT * FROM ' + ownerTables[index] + ' ORDER BY rowid')).toEqual(before[index]);
    expect(await rows('SELECT label,length_m FROM wire_cables WHERE project_id=2')).toEqual([{ label: '0001-К1', length_m: 0 }]);
    expect(await rows('SELECT * FROM wire_audit_events ORDER BY id')).toEqual(expect.arrayContaining(auditBefore));
    const events = await rows("SELECT * FROM wire_audit_events WHERE operation_id='" + key + "'"); expect(events).toHaveLength(8); expect(events.every(event => (event as { action: string }).action === 'maintenanceDelete')).toBe(true);
    expect(fs.readFileSync(path.join(root, 'documents/5/v1.pdf'), 'utf8')).toBe('synthetic 1'); expect(await rows('PRAGMA foreign_key_check')).toEqual([]);
  });
  test('preserves a real occupied I/O channel during wiring cleanup and removes its physical contacts before complete project deletion', async () => {
    await populate(); const structure = new IoPlacementStructure(database), channels = new IoPlacementChannels(database), signals = new SignalInstances(database);
    const cabinet = await structure.createCabinet(1, { name: '001-Шкаф', location: null, description: null }, 1), controller = await structure.createController(1, { cabinetId: cabinet.id, name: '001-ПЛК', model: null, description: null }, 1), station = await structure.createStation(1, { cabinetId: cabinet.id, controllerId: controller.id, name: '001-Станция', model: null, slots: [{ label: '00', acceptedFamilies: ['F'] }] }, 1), slot = (await structure.slots(1, station.id)).items[0];
    const definition = await structure.createDefinition(1, { name: '001-AI', manufacturer: null, article: '0001', family: 'F', occupiedSlots: 1, source: 'Синтетическая проверка', channels: [{ label: '00', modes: [{ key: 'AI', ioType: 'AI', interfaces: { kind: 'unrestricted' } }] }] }, 1), install = { definitionVersionId: definition.version.id, slotIds: [slot.id], name: '001-Модуль' }, installed = await structure.previewInstall(1, install), module = await structure.install(1, { ...install, previewToken: installed.previewToken, requestKey: randomUUID() }, 1), channel = (await channels.list(1, channelListSchema.parse({ moduleId: module.id }))).items[0];
    const detail = { deviceId: 101, signalId: 11, count: 1, nature: 'physical' as const }, detailed = await signals.preview(1, detail), instanceId = (await signals.detail(1, { ...detail, previewToken: detailed.previewToken, requestKey: randomUUID() }, 1)).instanceIds[0], assignment = { instanceId, channelId: channel.id, modeKey: 'AI', address: '00001', pinned: false }, checked = await channels.preview(1, assignment);
    await channels.assign(1, { ...assignment, previewToken: checked.previewToken, requestKey: randomUUID() }, 1);
    const addOwnedWiring = async () => {
      const strip = await writer.createStrip(1, { requestKey: randomUUID(), content: { label: '001-XT-IO', cabinetId: cabinet.id, location: null, description: null } }, 1), terminal = await writer.createPoint(1, { requestKey: randomUUID(), content: { kind: 'terminal', stripId: strip.id, label: '01', description: null } }, 1), contact = await writer.createPoint(1, { requestKey: randomUUID(), content: { kind: 'channel', channelId: channel.id, label: '01', description: null } }, 1), connection = await writer.createConnection(1, { requestKey: randomUUID(), content: { kind: 'jumper', label: '001-Перемычка', article: null, sectionMm2: null, fromPointId: terminal.id, toPointId: contact.id, sharing: { kind: 'exclusive' }, description: null } }, 1);
      await writer.createCircuit(1, { requestKey: randomUUID(), content: { label: '001-AI', kind: 'signal', instanceIds: [instanceId], connectionIds: [connection.id], description: null } }, 1);
    };
    await addOwnedWiring(); const ioTables = ['io_cabinets', 'io_controllers', 'io_stations', 'io_slots', 'io_module_definitions', 'io_module_definition_versions', 'io_modules', 'io_module_slots', 'io_channels', 'io_channel_modes', 'io_assignments', 'io_audit_events'], before = await Promise.all(ioTables.map(table => rows('SELECT * FROM ' + table + ' ORDER BY rowid')));
    const wiring = (await preview('project_wiring').expect(200)).body; await apply(wiring.scope, { previewToken: wiring.previewToken, confirmation: wiring.confirmation }).expect(200);
    for (let index = 0; index < ioTables.length; index++) expect(await rows('SELECT * FROM ' + ioTables[index] + ' ORDER BY rowid')).toEqual(before[index]);
    expect((await signals.summary(1)).counts.AI).toBe(3); expect((await channels.get(1, channel.id)).assignment?.address).toBe('00001'); expect(await rows('PRAGMA foreign_key_check')).toEqual([]);
    await addOwnedWiring(); await database.query("UPDATE projects SET code='COMPLETE' WHERE id=1"); const deletion = (await preview('project_delete').expect(200)).body;
    expect(deletion.counts).toMatchObject({ wire_points: 2, wire_strips: 1, wire_connections: 1, wire_circuits: 1, io_assignments: 1, io_channels: 1 }); await apply(deletion.scope, { previewToken: deletion.previewToken, confirmation: deletion.confirmation }).expect(200);
    for (const table of [...tables, ...ioTables]) expect(await rows('SELECT * FROM ' + table + ' WHERE project_id=1')).toEqual([]);
    expect(await rows('SELECT label FROM wire_cables WHERE project_id=2')).toEqual([{ label: '0001-К1' }]); expect(await rows('PRAGMA foreign_key_check')).toEqual([]); expect(await rows('PRAGMA integrity_check')).toEqual([{ integrity_check: 'ok' }]);
  });
  test('stale snapshots, wrong confirmation and late deletion failures cannot clear wiring partially', async () => {
    const { cable } = await populate(), scope = { action: 'project_wiring', projectId: 1 }, first = (await preview(scope.action).expect(200)).body;
    await writer.updateCable(1, cable.id, { requestKey: randomUUID(), expectedUpdatedAt: cable.updatedAt, changes: { description: 'Изменено' } }, 1);
    expect((await apply(scope, { previewToken: first.previewToken, confirmation: first.confirmation }).expect(409)).body.error.code).toBe('MAINTENANCE_CHANGED');
    const fresh = (await preview(scope.action).expect(200)).body, before = await Promise.all([...tables, 'wire_audit_events'].map(table => rows('SELECT * FROM ' + table + ' ORDER BY rowid')));
    await apply(scope, { previewToken: fresh.previewToken, confirmation: 'wrong' }).expect(400);
    await database.query("CREATE TRIGGER fail_wire_clear BEFORE DELETE ON wire_cables WHEN OLD.project_id=1 BEGIN SELECT RAISE(ABORT,'late cleanup failure'); END");
    await apply(scope, { previewToken: fresh.previewToken, confirmation: fresh.confirmation }).expect(500);
    for (let index = 0; index < before.length; index++) expect(await rows('SELECT * FROM ' + [...tables, 'wire_audit_events'][index] + ' ORDER BY rowid')).toEqual(before[index]);
    expect(await rows('SELECT * FROM maintenance_operations')).toEqual([]);
  });
  test('existing device/assignment clears require explicit unlinking, while complete deletion includes the wiring graph', async () => {
    await populate();
    expect((await preview('project_devices').expect(409)).body.error.code).toBe('PROJECT_WIRING_IN_USE');
    expect((await preview('project_assignments').expect(409)).body.error.code).toBe('PROJECT_WIRING_IN_USE');
    const scope = { action: 'project_delete', projectId: 1 }, checked = (await preview(scope.action).expect(200)).body;
    expect(checked.counts).toMatchObject({ wire_cables: 1, wire_points: 2, wire_circuit_instances: 2, wire_connections: 1, wire_audit_events: expect.any(Number) });
    const result = await apply(scope, { previewToken: checked.previewToken, confirmation: checked.confirmation }).expect(200); expect(result.body.cleanupPending).toBe(false);
    for (const table of [...tables, 'wire_audit_events']) expect(await rows('SELECT * FROM ' + table + ' WHERE project_id=1')).toEqual([]);
    expect(await rows('SELECT id FROM projects')).toEqual([{ id: 2 }]); expect(await rows('SELECT label FROM wire_cables')).toEqual([{ label: '0001-К1' }]); expect(fs.existsSync(path.join(root, 'documents/5/v1.pdf'))).toBe(false); expect(await rows('PRAGMA foreign_key_check')).toEqual([]);
  });
  test('only admin can clear wiring; archived projects and caller identity overrides reject', async () => {
    await populate();
    await request(app).post(prefix + '/preview').send({ action: 'project_wiring', projectId: 1 }).expect(401);
    await request(app).post(prefix + '/preview').set('Authorization', 'Bearer user').send({ action: 'project_wiring', projectId: 1 }).expect(403);
    await request(app).post(prefix + '/preview').set('Authorization', headers).send({ action: 'project_wiring', projectId: 1, actorId: 2 }).expect(400);
    await preview('project_wiring', 999).expect(404);
    await database.query("UPDATE projects SET status='archived' WHERE id=1"); expect((await preview('project_wiring').expect(409)).body.error.code).toBe('PROJECT_ARCHIVED');
  });
});
