import fs from 'fs';
import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';
import { QueryTypes, Sequelize } from 'sequelize';
import { engineeringFixture } from './fixtures/engineering';
import { ProjectCopyService } from '../src/services/ProjectCopyService';
import { WiringWriter } from '../src/services/WiringWriter';
import { WiringGraph } from '../src/services/WiringGraph';
import { SignalInstances } from '../src/services/SignalInstances';
import { IoPlacementStructure } from '../src/services/IoPlacementStructure';
import { IoPlacementChannels } from '../src/services/IoPlacementChannels';
import { channelListSchema } from '../src/contracts/ioPlacement';

describe('independent project copy of the physical wiring graph', () => {
  let directory: string, root: string, database: Sequelize, writer: WiringWriter, service: ProjectCopyService;
  const tables = ['wire_cables', 'wire_cores', 'wire_strips', 'wire_points', 'wire_connections', 'wire_circuits'];
  const select = <T extends object = Record<string, unknown>>(sql: string, replacements: Record<string, unknown> = {}) => database.query<T>(sql, { replacements, type: QueryTypes.SELECT });
  beforeEach(async () => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'asuopt-wire-copy-')); root = path.join(directory, 'uploads');
    fs.mkdirSync(path.join(root, 'documents/5'), { recursive: true });
    for (const version of [1, 2]) fs.writeFileSync(path.join(root, `documents/5/v${version}.pdf`), '%PDF-1.4 synthetic ' + version);
    database = await engineeringFixture(path.join(directory, 'db.sqlite'));
    await database.query("INSERT INTO project_members VALUES(1,2,'editor')");
    writer = new WiringWriter(database); service = new ProjectCopyService(database, root);
  });
  afterEach(async () => { await database.close(); fs.rmSync(directory, { recursive: true, force: true }); });
  const populate = async () => {
    const structure = new IoPlacementStructure(database), channels = new IoPlacementChannels(database), signals = new SignalInstances(database);
    const cabinet = await structure.createCabinet(1, { name: '0001-Шкаф', location: null, description: null }, 1), controller = await structure.createController(1, { cabinetId: cabinet.id, name: '0001-ПЛК', model: null, description: null }, 1);
    const station = await structure.createStation(1, { cabinetId: cabinet.id, controllerId: controller.id, name: '0001-Стойка', model: null, slots: [{ label: '00', acceptedFamilies: ['F'] }] }, 1), slot = (await structure.slots(1, station.id)).items[0];
    const definition = await structure.createDefinition(1, { name: 'AI', family: 'F', manufacturer: null, article: null, source: 'Синтетический каталог', occupiedSlots: 1, channels: [{ label: '00', modes: [{ key: 'AI', ioType: 'AI', interfaces: { kind: 'one_of', values: ['4–20 мА'] } }] }] }, 1);
    const install = { definitionVersionId: definition.version.id, slotIds: [slot.id], name: '0001-Модуль' }, preview = await structure.previewInstall(1, install), module = await structure.install(1, { ...install, previewToken: preview.previewToken, requestKey: randomUUID() }, 1);
    const channel = (await channels.list(1, channelListSchema.parse({ moduleId: module.id }))).items[0];
    const detail = { deviceId: 101, signalId: 11, count: 1, nature: 'physical' as const }, review = await signals.preview(1, detail), receipt = await signals.detail(1, { ...detail, previewToken: review.previewToken, requestKey: randomUUID() }, 1);
    let instance = await signals.get(1, receipt.instanceIds[0]); instance = await signals.update(1, instance.id, { expectedUpdatedAt: instance.updatedAt, changes: { electricalInterface: '4–20 мА' } }, 1);
    const assignment = { instanceId: instance.id, channelId: channel.id, modeKey: 'AI', address: '0001', pinned: true }, assignmentPreview = await channels.preview(1, assignment);
    await channels.assign(1, { ...assignment, previewToken: assignmentPreview.previewToken, requestKey: randomUUID() }, 1);
    const cable = await writer.createCable(1, { requestKey: randomUUID(), content: { label: '0001-К1', manufacturer: null, article: '0001', description: 'Кириллица', lengthM: null, lengthSource: null }, cores: [{ label: '01', kind: 'core', color: 'Белый', sectionMm2: 0.75, description: null }, { label: '02', kind: 'screen', color: null, sectionMm2: null, description: null }, { label: '03', kind: 'drain', color: null, sectionMm2: null, description: null }] }, 1);
    await writer.createCable(1, { requestKey: randomUUID(), content: { label: '0002-К2', manufacturer: null, article: null, description: null, lengthM: 0, lengthSource: 'Задано' }, cores: [] }, 1);
    const cores = await select<{ id: string; label: string }>('SELECT id,label FROM wire_cores WHERE cable_id=:id ORDER BY label', { id: cable.id });
    const strip = await writer.createStrip(1, { requestKey: randomUUID(), content: { label: '0001-XT', cabinetId: cabinet.id, location: 'Верхний ряд', description: null } }, 1);
    const device = await writer.createPoint(1, { requestKey: randomUUID(), content: { kind: 'device', deviceId: 101, label: '01', description: null } }, 1), terminal = await writer.createPoint(1, { requestKey: randomUUID(), content: { kind: 'terminal', stripId: strip.id, label: '001', description: null } }, 1), contact = await writer.createPoint(1, { requestKey: randomUUID(), content: { kind: 'channel', channelId: channel.id, label: 'AI+', description: null } }, 1), junction = await writer.createPoint(1, { requestKey: randomUUID(), content: { kind: 'junction', cabinetId: cabinet.id, label: 'PE', description: null } }, 1);
    const first = await writer.createConnection(1, { requestKey: randomUUID(), content: { kind: 'core', coreId: cores[0].id, fromPointId: device.id, toPointId: terminal.id, sharing: { kind: 'shared', reason: 'Общий проводник, указан явно' }, description: null } }, 1), second = await writer.createConnection(1, { requestKey: randomUUID(), content: { kind: 'jumper', label: '0001-J', article: null, sectionMm2: null, fromPointId: terminal.id, toPointId: contact.id, sharing: { kind: 'shared', reason: 'Общая перемычка' }, description: null } }, 1), screen = await writer.createConnection(1, { requestKey: randomUUID(), content: { kind: 'core', coreId: cores[1].id, fromPointId: junction.id, toPointId: null, sharing: { kind: 'exclusive' }, description: null } }, 1);
    for (const label of ['0001', '0002']) await writer.createCircuit(1, { requestKey: randomUUID(), content: { label, kind: 'signal', instanceIds: [instance.id], connectionIds: [first.id, second.id], description: null } }, 1);
    await writer.createCircuit(1, { requestKey: randomUUID(), content: { label: '0003-Экран', kind: 'screen', instanceIds: [instance.id], connectionIds: [screen.id], description: null } }, 1);
    return { instance, channel, cabinet, cable, first };
  };
  test('maps all UUIDs and owners, retains shared and unknown data, preserves counts and separates later edits', async () => {
    const source = await populate(), originals = await Promise.all(tables.map(table => select(`SELECT * FROM ${table} WHERE project_id=1 ORDER BY id`))), audit = await select('SELECT * FROM wire_audit_events ORDER BY id');
    expect((await new WiringGraph(database).instance(1, source.instance.id)).status).toBe('matches');
    await database.query("UPDATE projects SET status='archived' WHERE id=1");
    const copy = await service.copy(1, { name: 'Независимая копия', code: 'WIRECOPY' }, 2), target = copy.projectId;
    for (let index = 0; index < tables.length; index++) {
      const rows = await select(`SELECT * FROM ${tables[index]} WHERE project_id=:target ORDER BY id`, { target });
      expect(rows).toHaveLength(originals[index].length); expect(rows.every(row => !originals[index].some(original => original.id === row.id))).toBe(true);
      expect(rows.every(row => row.created_by === 2 && row.created_at === copy.project.createdAt && row.updated_at === copy.project.updatedAt)).toBe(true);
    }
    const [device] = await select<{ id: number }>('SELECT id FROM device_references WHERE project_id=:target', { target }), [instance] = await select<{ id: string }>('SELECT id FROM signal_instances WHERE project_id=:target', { target }), [channel] = await select<{ id: string }>('SELECT id FROM io_channels WHERE project_id=:target', { target }), [cabinet] = await select<{ id: string }>('SELECT id FROM io_cabinets WHERE project_id=:target', { target });
    expect(device.id).not.toBe(101); expect(channel.id).not.toBe(source.channel.id); expect(cabinet.id).not.toBe(source.cabinet.id);
    const points = await select('SELECT * FROM wire_points WHERE project_id=:target', { target });
    expect(points.find(row => row.kind === 'device')!.device_id).toBe(device.id); expect(points.find(row => row.kind === 'channel')!.channel_id).toBe(channel.id); expect(points.find(row => row.kind === 'junction')!.cabinet_id).toBe(cabinet.id);
    const [strip] = await select<{ id: string; cabinet_id: string }>('SELECT id,cabinet_id FROM wire_strips WHERE project_id=:target', { target });
    expect(strip.cabinet_id).toBe(cabinet.id); expect(points.find(row => row.kind === 'terminal')!.strip_id).toBe(strip.id);
    expect(await select('SELECT DISTINCT instance_id FROM wire_circuit_instances WHERE project_id=:target', { target })).toEqual([{ instance_id: instance.id }]);
    expect(await select('SELECT circuit_id,COUNT(*) n FROM wire_circuit_connections WHERE project_id=:target GROUP BY circuit_id ORDER BY n', { target })).toHaveLength(3);
    const shared = await select('SELECT * FROM wire_connections WHERE project_id=:target AND sharing_kind=\'shared\'', { target }); expect(shared).toHaveLength(2); expect(shared.some(row => row.sharing_reason === 'Общий проводник, указан явно')).toBe(true);
    expect(await select('SELECT COUNT(*) n FROM wire_connections WHERE project_id=:target AND to_point_id IS NULL', { target })).toEqual([{ n: 1 }]);
    expect(await select('SELECT label,length_m,article FROM wire_cables WHERE project_id=:target ORDER BY label', { target })).toEqual([{ label: '0001-К1', length_m: null, article: '0001' }, { label: '0002-К2', length_m: 0, article: null }]);
    expect((await new WiringGraph(database).instance(target, instance.id)).status).toBe('matches');
    expect((await new SignalInstances(database).summary(target)).counts.AI).toBe(3);
    expect(await select('SELECT * FROM wire_audit_events WHERE project_id=:target', { target })).toEqual([]); expect(await select('SELECT * FROM engineering_operation_results WHERE project_id=:target', { target })).toEqual([]);
    const [copiedCable] = await select<{ id: string; updated_at: string }>('SELECT id,updated_at FROM wire_cables WHERE project_id=:target AND label=\'0001-К1\'', { target });
    await writer.updateCable(target, copiedCable.id, { requestKey: randomUUID(), expectedUpdatedAt: copiedCable.updated_at, changes: { label: 'Изменена только копия' } }, 2);
    for (let index = 0; index < tables.length; index++) expect(await select(`SELECT * FROM ${tables[index]} WHERE project_id=1 ORDER BY id`)).toEqual(originals[index]);
    expect(await select('SELECT * FROM wire_audit_events WHERE project_id=1 ORDER BY id')).toEqual(audit);
    expect(await select('PRAGMA foreign_key_check')).toEqual([]); expect(await select('PRAGMA integrity_check')).toEqual([{ integrity_check: 'ok' }]);
  });
  test('late copied connection failure rolls back target structure and receipts while keeping original files and graph', async () => {
    await populate(); const before = await Promise.all(tables.map(table => select(`SELECT * FROM ${table} ORDER BY id`)));
    await database.query("CREATE TRIGGER fail_copied_wiring BEFORE INSERT ON wire_connections WHEN NEW.project_id<>1 BEGIN SELECT RAISE(ABORT,'late wiring copy failure'); END");
    await expect(service.copy(1, { name: 'Не должна сохраниться', code: 'FAILWIRE' }, 2)).rejects.toThrow();
    expect(await select("SELECT id FROM projects WHERE code='FAILWIRE'")).toEqual([]);
    for (let index = 0; index < tables.length; index++) expect(await select(`SELECT * FROM ${tables[index]} ORDER BY id`)).toEqual(before[index]);
    for (const table of ['signal_instances', 'io_channels', 'io_cabinets', 'engineering_operation_results']) expect(await select(`SELECT * FROM ${table} WHERE project_id NOT IN (1,2)`)).toEqual([]);
    expect(fs.readdirSync(path.join(root, 'copies'))).toEqual([]); expect(fs.readFileSync(path.join(root, 'documents/5/v1.pdf'), 'utf8')).toBe('%PDF-1.4 synthetic 1');
    expect(await select('SELECT state FROM storage_operations')).toEqual([{ state: 'discarded' }]); expect(await select('PRAGMA foreign_key_check')).toEqual([]);
  });
  test('unmapped device owner in a damaged source is rejected instead of retaining its old identity', async () => {
    // Corruption is confined to this disposable fixture. Production still enforces its composite foreign keys.
    await database.query('PRAGMA foreign_keys=OFF');
    await database.query("INSERT INTO wire_points(id,project_id,kind,label,device_id,created_by,created_at,updated_at) VALUES(:id,1,'device','01',999999,1,'stamp','stamp')", { replacements: { id: randomUUID() } });
    await database.query('PRAGMA foreign_keys=ON');
    await expect(service.copy(1, { name: 'Повреждённый источник', code: 'INVALIDWIRE' }, 2)).rejects.toMatchObject({ code: 'PROJECT_COPY_INVALID_WIRING', statusCode: 409 });
    expect(await select("SELECT id FROM projects WHERE code='INVALIDWIRE'")).toEqual([]);
    expect(await select('SELECT COUNT(*) n FROM wire_points')).toEqual([{ n: 1 }]);
    expect(fs.readdirSync(path.join(root, 'copies'))).toEqual([]); expect(await select('SELECT state FROM storage_operations')).toEqual([{ state: 'discarded' }]);
  });
});
