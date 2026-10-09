import fs from 'fs';
import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';
import { Sequelize, QueryTypes } from 'sequelize';
import { engineeringFixture } from './fixtures/engineering';
import { WiringWriter } from '../src/services/WiringWriter';
import { WiringGraph } from '../src/services/WiringGraph';
import { SignalInstances } from '../src/services/SignalInstances';
import { IoPlacementStructure } from '../src/services/IoPlacementStructure';
import { IoPlacementChannels } from '../src/services/IoPlacementChannels';
import { channelListSchema, type ModuleDefinition } from '../src/contracts/ioPlacement';
import type { SignalNature } from '../src/contracts/signalInstances';

describe('actual circuit paths and canonical channel comparison', () => {
  let database: Sequelize, directory: string, writer: WiringWriter, graph: WiringGraph, signals: SignalInstances, structure: IoPlacementStructure, channels: IoPlacementChannels;
  beforeEach(async () => { directory = fs.mkdtempSync(path.join(os.tmpdir(), 'asuopt-wire-graph-')); database = await engineeringFixture(path.join(directory, 'db.sqlite')); await database.query('UPDATE device_signals SET count=4 WHERE deviceReferenceId=101 AND signalId=11'); writer = new WiringWriter(database); graph = new WiringGraph(database); signals = new SignalInstances(database); structure = new IoPlacementStructure(database); channels = new IoPlacementChannels(database); });
  afterEach(async () => { await database.close(); fs.rmSync(directory, { recursive: true, force: true }); });
  const instance = async (nature: SignalNature = 'physical') => { const input = { deviceId: 101, signalId: 11, count: 1, nature }, preview = await signals.preview(1, input), result = await signals.detail(1, { ...input, previewToken: preview.previewToken, requestKey: randomUUID() }, 1); let row = await signals.get(1, result.instanceIds[0]); row = await signals.update(1, row.id, { expectedUpdatedAt: row.updatedAt, changes: { electricalInterface: '4–20 мА' } }, 1); return row; };
  const hardware = async () => {
    const cabinet = await structure.createCabinet(1, { name: '001-Шкаф', location: null, description: null }, 1), controller = await structure.createController(1, { cabinetId: cabinet.id, name: '001-ПЛК', model: null, description: null }, 1), station = await structure.createStation(1, { cabinetId: cabinet.id, controllerId: controller.id, name: '001-Стойка', model: null, slots: [{ label: '00', acceptedFamilies: ['F'] }] }, 1), slots = (await structure.slots(1, station.id)).items;
    const content: ModuleDefinition = { name: 'Явный AI', family: 'F', manufacturer: null, article: null, source: 'Синтетический каталог', occupiedSlots: 1, channels: ['00', '01'].map(label => ({ label, modes: [{ key: 'AI', ioType: 'AI', interfaces: { kind: 'one_of', values: ['4–20 мА'] } }] })) }, definition = await structure.createDefinition(1, content, 1), input = { definitionVersionId: definition.version.id, slotIds: [slots[0].id], name: '001-Модуль' }, preview = await structure.previewInstall(1, input);
    const module = await structure.install(1, { ...input, previewToken: preview.previewToken, requestKey: randomUUID() }, 1); return (await channels.list(1, channelListSchema.parse({ moduleId: module.id }))).items;
  };
  const assign = async (instanceId: string, channelId: string) => { const input = { instanceId, channelId, modeKey: 'AI', address: null, pinned: false }, preview = await channels.preview(1, input); return channels.assign(1, { ...input, previewToken: preview.previewToken, requestKey: randomUUID(), ...(preview.wiringImpact?.requiresConfirmation ? { wiringConfirmation:'СОХРАНИТЬ ФИЗИЧЕСКУЮ ПРОВОДКУ' as const } : {}) }, 1); };
  const devicePoint = (label: string) => writer.createPoint(1, { requestKey: randomUUID(), content: { kind: 'device', deviceId: 101, label, description: null } }, 1);
  const channelPoint = (channelId: string, label: string) => writer.createPoint(1, { requestKey: randomUUID(), content: { kind: 'channel', channelId, label, description: null } }, 1);
  const junction = (label: string) => writer.createPoint(1, { requestKey: randomUUID(), content: { kind: 'junction', cabinetId: null, label, description: null } }, 1);
  const jumper = (fromPointId: string | null, toPointId: string | null) => writer.createConnection(1, { requestKey: randomUUID(), content: { kind: 'jumper', label: null, article: null, sectionMm2: null, fromPointId, toPointId, sharing: { kind: 'exclusive' }, description: null } }, 1);
  const circuit = (label: string, instanceIds: string[], connectionIds: string[]) => writer.createCircuit(1, { requestKey: randomUUID(), content: { label, kind: 'signal', description: null, instanceIds, connectionIds } }, 1);
  test('two cables via explicit terminals prove both independent conductors to the assigned channel', async () => {
    const target = (await hardware())[0], signal = await instance(); await assign(signal.id, target.id);
    const strip = await writer.createStrip(1, { requestKey: randomUUID(), content: { label: '001-XT', cabinetId: null, location: null, description: null } }, 1), cables = [];
    for (const label of ['001-К1', '002-К2']) cables.push(await writer.createCable(1, { requestKey: randomUUID(), content: { label, manufacturer: null, article: null, description: null, lengthM: null, lengthSource: null }, cores: ['01', '02'].map(core => ({ label: core, kind: 'core' as const, color: null, sectionMm2: null, description: null })) }, 1));
    const edges = [];
    for (const label of ['01', '02']) {
      const from = await devicePoint(label), middle = await writer.createPoint(1, { requestKey: randomUUID(), content: { kind: 'terminal', stripId: strip.id, label, description: null } }, 1), to = await channelPoint(target.id, label);
      for (const [index, ends] of [[0, [from.id, middle.id]], [1, [middle.id, to.id]]] as const) {
        const [core] = await database.query<{ id: string }>('SELECT id FROM wire_cores WHERE cable_id=:id AND label=:label', { replacements: { id: cables[index].id, label }, type: QueryTypes.SELECT });
        edges.push(await writer.createConnection(1, { requestKey: randomUUID(), content: { kind: 'core', coreId: core.id, fromPointId: ends[0], toPointId: ends[1], sharing: { kind: 'exclusive' }, description: null } }, 1));
      }
    }
    await circuit('001-Сигнал', [signal.id], edges.map(edge => edge.id));
    const result = await graph.instance(1, signal.id); expect(result).toMatchObject({ status: 'matches', assignedChannelId: target.id }); expect(result.paths).toHaveLength(2);
    expect(result.paths.every(value => value.connectionIds.length === 2 && value.pointIds.length === 3)).toBe(true);
    expect(result.circuits[0].topology.components).toHaveLength(2); expect(new Set(result.circuits[0].connections.map(edge => edge.cableId)).size).toBe(2);
    expect(await graph.instance(1, signal.id)).toEqual(result);
    await expect(graph.instance(2, signal.id)).rejects.toMatchObject({ code: 'WIRING_INSTANCE_NOT_FOUND' });
  });
  test('moving I/O changes graph fingerprint and exposes old physical channel without moving wire ends', async () => {
    const targets = await hardware(), signal = await instance(); await assign(signal.id, targets[0].id);
    const from = await devicePoint('01'), to = await channelPoint(targets[0].id, '01'), edge = await jumper(from.id, to.id); await circuit('001', [signal.id], [edge.id]);
    const before = await graph.instance(1, signal.id); expect(before.status).toBe('matches');
    await assign(signal.id, targets[1].id);
    const after = await graph.instance(1, signal.id); expect(after.status).toBe('mismatch'); expect(after.fingerprint).not.toBe(before.fingerprint); expect(after.paths[0].channelId).toBe(targets[0].id); expect(after.circuits[0].connections[0].toPointId).toBe(to.id);
  });
  test('different circuits cannot bridge a path even when they share a junction point', async () => {
    const target = (await hardware())[0], signal = await instance(); await assign(signal.id, target.id);
    const from = await devicePoint('01'), middle = await junction('01'), to = await channelPoint(target.id, '01'), first = await jumper(from.id, middle.id), second = await jumper(middle.id, to.id);
    await circuit('Половина 01', [signal.id], [first.id]); await circuit('Половина 02', [signal.id], [second.id]);
    const result = await graph.instance(1, signal.id); expect(result.status).toBe('incomplete'); expect(result.paths).toEqual([]); expect(result.circuits).toHaveLength(2);
  });
  test('unknown end is explicit; an empty linked signal circuit never proves completion', async () => {
    const target = (await hardware())[0], signal = await instance(); await assign(signal.id, target.id);
    const from = await devicePoint('01'), edge = await jumper(from.id, null), item = await circuit('Незавершённая', [signal.id], [edge.id]);
    const result = await graph.circuit(1, item.id); expect(result.topology.missingEnds).toEqual([{ connectionId: edge.id, side: 'to' }]); expect((await graph.instance(1, signal.id)).status).toBe('incomplete');
    await writer.updateCircuit(1, item.id, { requestKey: randomUUID(), expectedUpdatedAt: item.updatedAt, changes: { connectionIds: [] } }, 1);
    expect((await graph.instance(1, signal.id)).status).toBe('incomplete');
  });
  test('power and screen do not substitute for a signal path; shared conductor stays one object', async () => {
    const targets = await hardware(), first = await instance(), second = await instance(); await assign(first.id, targets[0].id); await assign(second.id, targets[1].id);
    const edge = await writer.createConnection(1, { requestKey: randomUUID(), content: { kind: 'jumper', label: 'Общее питание', article: null, sectionMm2: null, fromPointId: null, toPointId: null, sharing: { kind: 'shared', reason: 'Общий провод' }, description: null } }, 1);
    for (const label of ['01', '02']) await writer.createCircuit(1, { requestKey: randomUUID(), content: { label, kind: 'power', description: null, instanceIds: [first.id, second.id], connectionIds: [edge.id] } }, 1);
    expect((await graph.instance(1, first.id)).status).toBe('no_wiring'); expect((await graph.instance(1, second.id)).status).toBe('no_wiring');
    expect(await database.query('SELECT COUNT(*) total FROM wire_connections', { type: QueryTypes.SELECT })).toEqual([{ total: 1 }]);
  });
  test('unclassified is unresolved; logical/network require no invented physical channel', async () => {
    const unknown = await instance('unclassified'), logical = await instance('logical'), network = await instance('network'), physical = await instance('physical');
    expect((await graph.instance(1, unknown.id)).status).toBe('unclassified'); expect((await graph.instance(1, logical.id)).status).toBe('not_required'); expect((await graph.instance(1, network.id)).status).toBe('not_required'); expect((await graph.instance(1, physical.id)).status).toBe('unassigned');
  });
  test('graph bound fails explicitly instead of silently dropping linked circuits', async () => {
    const signal = await instance();
    await database.transaction(async transaction => { for (let index = 0; index < 101; index++) { const id = randomUUID(); await database.query("INSERT INTO wire_circuits(id,project_id,label,kind,created_by,created_at,updated_at) VALUES(:id,1,:label,'signal',1,'2026-10-05','2026-10-05')", { replacements: { id, label: String(index) }, transaction }); await database.query('INSERT INTO wire_circuit_instances(project_id,circuit_id,instance_id) VALUES(1,:id,:instanceId)', { replacements: { id, instanceId: signal.id }, transaction }); } });
    await expect(graph.instance(1, signal.id)).rejects.toMatchObject({ code: 'WIRING_GRAPH_TOO_LARGE' });
  });
});
