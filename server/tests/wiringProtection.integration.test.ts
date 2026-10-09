import fs from 'fs';
import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';
import { QueryTypes, Sequelize } from 'sequelize';
import { engineeringFixture } from './fixtures/engineering';
import { WiringWriter } from '../src/services/WiringWriter';
import { WiringDeletion } from '../src/services/WiringDeletion';
import { ProjectDeviceWriter } from '../src/services/ProjectDeviceWriter';
import { ProjectDeviceReader } from '../src/services/ProjectDeviceReader';
import { SignalInstances } from '../src/services/SignalInstances';
import { IoPlacementStructure } from '../src/services/IoPlacementStructure';
import { IoPlacementChannels } from '../src/services/IoPlacementChannels';
import { channelListSchema } from '../src/contracts/ioPlacement';

describe('explicit wiring dependencies before canonical owner removal', () => {
  let directory: string, database: Sequelize, wires: WiringWriter, devices: ProjectDeviceWriter, signals: SignalInstances, structure: IoPlacementStructure;
  const select = (sql: string) => database.query(sql, { type: QueryTypes.SELECT });
  beforeEach(async () => { directory = fs.mkdtempSync(path.join(os.tmpdir(), 'asuopt-wire-protect-')); database = await engineeringFixture(path.join(directory, 'db.sqlite')); wires = new WiringWriter(database); devices = new ProjectDeviceWriter(database); signals = new SignalInstances(database); structure = new IoPlacementStructure(database); });
  afterEach(async () => { await database.close(); fs.rmSync(directory, { recursive: true, force: true }); });
  const freePoint = async (id: string) => { const deletion = new WiringDeletion(database), point = await wires.reader.get(1, 'point', id), preview = await deletion.preview(1, 'point', id, { expectedUpdatedAt: point.updatedAt }); await deletion.remove(1, 'point', id, { expectedUpdatedAt: point.updatedAt, previewToken: preview.previewToken, requestKey: randomUUID(), confirmation: 'УДАЛИТЬ ОБЪЕКТ ПРОВОДКИ' }, 1); };
  const instance = async () => { const input = { deviceId: 101, signalId: 11, count: 1, nature: 'logical' as const }, preview = await signals.preview(1, input), result = await signals.detail(1, { ...input, previewToken: preview.previewToken, requestKey: randomUUID() }, 1); return signals.get(1, result.instanceIds[0]); };
  const circuit = (instanceId: string) => wires.createCircuit(1, { requestKey: randomUUID(), content: { label: '0001', kind: 'signal', instanceIds: [instanceId], connectionIds: [], description: null } }, 1);
  test('device contact blocks deletion with an actionable conflict; explicit contact removal releases owner', async () => {
    const point = await wires.createPoint(1, { requestKey: randomUUID(), content: { kind: 'device', deviceId: 101, label: '01', description: null } }, 1), device = (await new ProjectDeviceReader(database).detail(1, 101)).device;
    const before = await select('SELECT * FROM device_signals ORDER BY id');
    await expect(devices.remove(1, 101, device.updatedAt, { actorId: 1 })).rejects.toMatchObject({ code: 'DEVICE_WIRING_IN_USE', statusCode: 409 });
    expect(await select('SELECT * FROM device_signals ORDER BY id')).toEqual(before); expect(await select('SELECT COUNT(*) n FROM wire_points')).toEqual([{ n: 1 }]);
    await expect(devices.remove(2, 101, device.updatedAt, { actorId: 1 })).rejects.toMatchObject({ code: 'DEVICE_NOT_FOUND', statusCode: 404 });
    await freePoint(point.id); await devices.remove(1, 101, device.updatedAt, { actorId: 1 });
    expect(await select('SELECT id FROM device_references WHERE id=101')).toEqual([]); expect(await select('PRAGMA foreign_key_check')).toEqual([]);
  });
  test('device is protected by circuit membership even when no device contact or I/O assignment exists', async () => {
    const row = await instance(); await circuit(row.id);
    const device = (await new ProjectDeviceReader(database).detail(1, 101)).device, before = await select('SELECT * FROM signal_instances ORDER BY id');
    await expect(devices.remove(1, 101, device.updatedAt, { actorId: 1 })).rejects.toMatchObject({ code: 'DEVICE_WIRING_IN_USE', statusCode: 409 });
    expect(await select('SELECT * FROM signal_instances ORDER BY id')).toEqual(before); expect((await signals.summary(1)).counts.AI).toBe(3);
  });
  test('return to aggregates requires explicit unlinking of the instance, preserves quantities and successful retry receipt', async () => {
    const row = await instance(), link = await circuit(row.id), body = { expectedUpdatedAt: row.updatedAt, confirmation: 'ВЕРНУТЬ В КОЛИЧЕСТВЕННЫЙ УЧЁТ' as const, requestKey: randomUUID() }, before = await select('SELECT * FROM engineering_operation_results ORDER BY rowid');
    await expect(signals.undetail(1, row.id, body, 1)).rejects.toMatchObject({ code: 'SIGNAL_INSTANCE_WIRING_IN_USE', statusCode: 409 });
    expect(await select('SELECT * FROM engineering_operation_results ORDER BY rowid')).toEqual(before);
    await wires.updateCircuit(1, link.id, { requestKey: randomUUID(), expectedUpdatedAt: link.updatedAt, changes: { instanceIds: [] } }, 1);
    const result = await signals.undetail(1, row.id, body, 1); expect(await signals.undetail(1, row.id, body, 1)).toEqual(result);
    expect(await signals.summary(1)).toMatchObject({ counts: { AI: 3 }, detailed: { AI: 0 }, undetailed: { AI: 3 } }); expect(await select('PRAGMA foreign_key_check')).toEqual([]);
  });
  test('cabinet is protected by explicitly owned strips and junctions until both are detached', async () => {
    const cabinet = await structure.createCabinet(1, { name: '0001', location: null, description: null }, 1), strip = await wires.createStrip(1, { requestKey: randomUUID(), content: { label: '0001-XT', cabinetId: cabinet.id, location: null, description: null } }, 1), point = await wires.createPoint(1, { requestKey: randomUUID(), content: { kind: 'junction', cabinetId: cabinet.id, label: 'PE', description: null } }, 1);
    const body = { expectedUpdatedAt: cabinet.updatedAt, requestKey: randomUUID(), confirmation: 'УДАЛИТЬ' as const };
    await expect(structure.remove(1, 'cabinet', cabinet.id, body, 1)).rejects.toMatchObject({ code: 'IO_WIRING_IN_USE', statusCode: 409 });
    await wires.updateStrip(1, strip.id, { requestKey: randomUUID(), expectedUpdatedAt: strip.updatedAt, changes: { cabinetId: null } }, 1);
    await expect(structure.remove(1, 'cabinet', cabinet.id, body, 1)).rejects.toMatchObject({ code: 'IO_WIRING_IN_USE', statusCode: 409 });
    await freePoint(point.id); const removed = await structure.remove(1, 'cabinet', cabinet.id, body, 1); expect(await structure.remove(1, 'cabinet', cabinet.id, body, 1)).toEqual(removed);
    expect(await select('SELECT COUNT(*) n FROM wire_strips')).toEqual([{ n: 1 }]); expect(await select('PRAGMA foreign_key_check')).toEqual([]);
  });
  test('unassigned module remains protected while its real channel has a physical contact', async () => {
    const cabinet = await structure.createCabinet(1, { name: '0001', location: null, description: null }, 1), controller = await structure.createController(1, { cabinetId: cabinet.id, name: '0001', model: null, description: null }, 1), station = await structure.createStation(1, { cabinetId: cabinet.id, controllerId: controller.id, name: '0001', model: null, slots: [{ label: '00', acceptedFamilies: ['F'] }] }, 1), slot = (await structure.slots(1, station.id)).items[0];
    const definition = await structure.createDefinition(1, { name: 'AI', family: 'F', source: 'Синтетический каталог', manufacturer: null, article: null, occupiedSlots: 1, channels: [{ label: '00', modes: [{ key: 'AI', ioType: 'AI', interfaces: { kind: 'unrestricted' } }] }] }, 1), input = { definitionVersionId: definition.version.id, slotIds: [slot.id], name: '0001-Модуль' }, preview = await structure.previewInstall(1, input), module = await structure.install(1, { ...input, previewToken: preview.previewToken, requestKey: randomUUID() }, 1), channel = (await new IoPlacementChannels(database).list(1, channelListSchema.parse({ moduleId: module.id }))).items[0];
    const point = await wires.createPoint(1, { requestKey: randomUUID(), content: { kind: 'channel', channelId: channel.id, label: 'AI+', description: null } }, 1), body = { expectedUpdatedAt: module.updatedAt, requestKey: randomUUID(), confirmation: 'УДАЛИТЬ' as const };
    await expect(structure.remove(1, 'module', module.id, body, 1)).rejects.toMatchObject({ code: 'IO_WIRING_IN_USE', statusCode: 409 });
    expect((await new IoPlacementChannels(database).get(1, channel.id)).assignment).toBeNull();
    await freePoint(point.id); await structure.remove(1, 'module', module.id, body, 1);
    expect(await select('SELECT * FROM io_channels')).toEqual([]); expect(await select('PRAGMA foreign_key_check')).toEqual([]);
  });
});
