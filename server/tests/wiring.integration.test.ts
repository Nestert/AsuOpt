import fs from 'fs';
import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';
import { QueryTypes, Sequelize } from 'sequelize';
import { engineeringFixture } from './fixtures/engineering';
import { WiringWriter } from '../src/services/WiringWriter';
import { WiringReader } from '../src/services/WiringReader';
import type { CableCreate, WireConnectionCreate } from '../src/contracts/wiring';

describe('canonical wiring writes on an isolated SQLite', () => {
  let directory: string, database: Sequelize, writer: WiringWriter, reader: WiringReader;
  beforeEach(async () => { directory = fs.mkdtempSync(path.join(os.tmpdir(), 'asuopt-wire-writer-')); database = await engineeringFixture(path.join(directory, 'db.sqlite')); writer = new WiringWriter(database); reader = new WiringReader(database); });
  afterEach(async () => { await database.close(); fs.rmSync(directory, { recursive: true, force: true }); });
  const cableInput = (): CableCreate => ({ requestKey: randomUUID(), content: { label: '001-Кабель', manufacturer: null, article: null, description: '  примечание\n', lengthM: null, lengthSource: null }, cores: [{ label: '01', kind: 'core', color: null, sectionMm2: null, description: null }, { label: 'Э', kind: 'screen', color: null, sectionMm2: null, description: null }] });
  const select = (sql: string) => database.query(sql, { type: QueryTypes.SELECT });
  const firstCore = async (cableId: string) => (await database.query<{ id: string }>('SELECT id FROM wire_cores WHERE cable_id=:id AND label=\'01\'', { replacements: { id: cableId }, type: QueryTypes.SELECT }))[0].id;
  test('creates cable and explicit cores atomically; replay retains UUIDs and one audit operation', async () => {
    const input = cableInput(), before = await select('SELECT * FROM device_references ORDER BY id'), result = await writer.createCable(1, input, 1);
    expect(result).toMatchObject({ label: '001-Кабель', lengthM: null, description: '  примечание\n', cores: 2, connections: 0 });
    expect(await writer.createCable(1, input, 1)).toEqual(result);
    expect(await select('SELECT * FROM device_references ORDER BY id')).toEqual(before);
    expect(await select('SELECT COUNT(*) total,COUNT(DISTINCT operation_id) operations FROM wire_audit_events')).toEqual([{ total: 3, operations: 1 }]);
    expect(await select('SELECT COUNT(*) total FROM engineering_operation_results')).toEqual([{ total: 1 }]);
    await expect(writer.createCable(1, { ...input, content: { ...input.content, label: 'Другой' } }, 1)).rejects.toMatchObject({ code: 'ENGINEERING_REQUEST_KEY_REUSED' });
    await expect(writer.createCable(1, input, 2)).rejects.toMatchObject({ code: 'ENGINEERING_REQUEST_KEY_REUSED' });
  });
  test('a failed core write rolls back cable, every core, audit and receipt', async () => {
    await database.query("CREATE TRIGGER fail_screen BEFORE INSERT ON wire_cores WHEN NEW.kind='screen' BEGIN SELECT RAISE(ABORT,'synthetic failure'); END");
    await expect(writer.createCable(1, cableInput(), 1)).rejects.toThrow();
    for (const table of ['wire_cables', 'wire_cores', 'wire_audit_events', 'engineering_operation_results']) expect(await select('SELECT * FROM ' + table)).toEqual([]);
  });
  test('scopes canonical owners and endpoints to their project; retains missing ends visibly', async () => {
    const pointInput = { requestKey: randomUUID(), content: { kind: 'device' as const, deviceId: 101, label: '01', description: null } };
    await expect(writer.createPoint(2, pointInput, 1)).rejects.toMatchObject({ code: 'WIRING_OWNER_NOT_FOUND' });
    const point = await writer.createPoint(1, pointInput, 1), cable = await writer.createCable(1, cableInput(), 1), coreId = await firstCore(cable.id);
    const input: WireConnectionCreate = { requestKey: randomUUID(), content: { kind: 'core', coreId, fromPointId: point.id, toPointId: null, sharing: { kind: 'exclusive' }, description: null } };
    await expect(writer.createConnection(2, input, 1)).rejects.toMatchObject({ code: 'WIRING_ENTITY_NOT_FOUND' });
    const edge = await writer.createConnection(1, input, 1);
    expect(edge).toMatchObject({ from: { kind: 'device', deviceId: 101, label: '01', connectionEnds: 1 }, to: null, toPointId: null, cableId: cable.id, coreLabel: '01', circuits: 0 });
    expect(await reader.get(1, 'cable', cable.id)).toMatchObject({ connections: 1, incompleteConnections: 1 });
    await expect(reader.get(2, 'connection', edge.id)).rejects.toMatchObject({ code: 'WIRING_ENTITY_NOT_FOUND' });
    await expect(writer.createConnection(1, { ...input, requestKey: randomUUID() }, 1)).rejects.toMatchObject({ code: 'WIRING_DUPLICATE' });
  });
  test('exclusive conductor cannot join two circuits; explicit sharing retains one physical object', async () => {
    const cable = await writer.createCable(1, cableInput(), 1), coreId = await firstCore(cable.id), edge = await writer.createConnection(1, { requestKey: randomUUID(), content: { kind: 'core', coreId, fromPointId: null, toPointId: null, description: null, sharing: { kind: 'exclusive' } } }, 1);
    const circuit = (label: string, connectionId: string) => ({ requestKey: randomUUID(), content: { label, kind: 'power' as const, description: null, instanceIds: [], connectionIds: [connectionId] } });
    const one = await writer.createCircuit(1, circuit('Питание 01', edge.id), 1);
    expect(one).toMatchObject({ incompleteConnections: 1, connectionIds: [edge.id] });
    const before = await select('SELECT * FROM engineering_operation_results');
    await expect(writer.createCircuit(1, circuit('Питание 02', edge.id), 1)).rejects.toMatchObject({ code: 'WIRING_SHARING_REQUIRED' });
    expect(await select('SELECT * FROM engineering_operation_results')).toEqual(before);
    const shared = await writer.createConnection(1, { requestKey: randomUUID(), content: { kind: 'jumper', label: 'Общий', article: null, sectionMm2: null, fromPointId: null, toPointId: null, description: null, sharing: { kind: 'shared', reason: '  Общий возврат\n' } } }, 1);
    await writer.createCircuit(1, circuit('Общая 01', shared.id), 1); await writer.createCircuit(1, circuit('Общая 02', shared.id), 1);
    expect(await reader.get(1, 'connection', shared.id)).toMatchObject({ circuits: 2, sharing: { kind: 'shared', reason: '  Общий возврат\n' } });
    expect(await select('SELECT COUNT(*) total FROM wire_connections')).toEqual([{ total: 2 }]);
  });
  test('archive blocks new writes but permits retrieval and identical completed receipt', async () => {
    const input = cableInput(), cable = await writer.createCable(1, input, 1);
    await database.query("UPDATE projects SET status='archived' WHERE id=1");
    expect(await writer.createCable(1, input, 1)).toEqual(cable);
    expect(await reader.get(1, 'cable', cable.id)).toEqual(cable);
    await expect(writer.createCable(1, { ...input, requestKey: randomUUID() }, 1)).rejects.toMatchObject({ code: 'PROJECT_ARCHIVED' });
    await expect(writer.createCable(1, input, 0)).rejects.toMatchObject({ code: 'ACTOR_REQUIRED' });
    expect(await select('PRAGMA foreign_key_check')).toEqual([]);
  });
  test('stale edits reject; sparse updates preserve unknown lengths and complete receipt replay', async () => {
    const cable = await writer.createCable(1, cableInput(), 1), input = { requestKey: randomUUID(), expectedUpdatedAt: cable.updatedAt, changes: { label: '002-Кабель' } };
    const updated = await writer.updateCable(1, cable.id, input, 1);
    expect(updated).toMatchObject({ label: '002-Кабель', lengthM: null, description: '  примечание\n', cores: 2 });
    expect(updated.updatedAt).not.toBe(cable.updatedAt);
    expect(await writer.updateCable(1, cable.id, input, 1)).toEqual(updated);
    await expect(writer.updateCable(1, cable.id, { ...input, requestKey: randomUUID() }, 1)).rejects.toMatchObject({ code: 'WIRING_ENTITY_CHANGED' });
    await expect(writer.updateCable(2, cable.id, { ...input, requestKey: randomUUID() }, 1)).rejects.toMatchObject({ code: 'WIRING_ENTITY_NOT_FOUND' });
  });
  test('circuit metadata edit retains links; explicit unlink allows shared connection to become exclusive', async () => {
    const edge = await writer.createConnection(1, { requestKey: randomUUID(), content: { kind: 'jumper', label: null, article: null, sectionMm2: null, fromPointId: null, toPointId: null, description: null, sharing: { kind: 'shared', reason: 'Общее питание' } } }, 1);
    const make = (label: string) => writer.createCircuit(1, { requestKey: randomUUID(), content: { label, kind: 'power', description: null, instanceIds: [], connectionIds: [edge.id] } }, 1);
    const one = await make('01'), two = await make('02');
    await expect(writer.updateConnection(1, edge.id, { kind: 'jumper', requestKey: randomUUID(), expectedUpdatedAt: edge.updatedAt, changes: { sharing: { kind: 'exclusive' } } }, 1)).rejects.toMatchObject({ code: 'WIRING_SHARING_REQUIRED' });
    const updated = await writer.updateCircuit(1, one.id, { requestKey: randomUUID(), expectedUpdatedAt: one.updatedAt, changes: { description: 'Два потребителя' } }, 1);
    expect(updated.connectionIds).toEqual([edge.id]);
    await writer.updateCircuit(1, two.id, { requestKey: randomUUID(), expectedUpdatedAt: two.updatedAt, changes: { connectionIds: [] } }, 1);
    const exclusive = await writer.updateConnection(1, edge.id, { kind: 'jumper', requestKey: randomUUID(), expectedUpdatedAt: edge.updatedAt, changes: { sharing: { kind: 'exclusive' } } }, 1);
    expect(exclusive).toMatchObject({ sharing: { kind: 'exclusive' }, circuits: 1 });
    expect(await select('PRAGMA foreign_key_check')).toEqual([]);
  });
  test('invalid replacement links roll back circuit metadata, existing membership, audit and receipt', async () => {
    const edge = await writer.createConnection(1, { requestKey: randomUUID(), content: { kind: 'jumper', label: null, article: null, sectionMm2: null, fromPointId: null, toPointId: null, description: null, sharing: { kind: 'exclusive' } } }, 1);
    const circuit = await writer.createCircuit(1, { requestKey: randomUUID(), content: { label: '01', kind: 'signal', description: null, instanceIds: [], connectionIds: [edge.id] } }, 1);
    const beforeAudit = await select('SELECT * FROM wire_audit_events'), beforeReceipt = await select('SELECT * FROM engineering_operation_results');
    await expect(writer.updateCircuit(1, circuit.id, { requestKey: randomUUID(), expectedUpdatedAt: circuit.updatedAt, changes: { label: 'Изменено', connectionIds: [randomUUID()] } }, 1)).rejects.toMatchObject({ code: 'WIRING_ENTITY_NOT_FOUND' });
    expect(await reader.get(1, 'circuit', circuit.id)).toEqual(circuit);
    expect(await select('SELECT * FROM wire_audit_events')).toEqual(beforeAudit);
    expect(await select('SELECT * FROM engineering_operation_results')).toEqual(beforeReceipt);
  });
  test('lists preserve totals across pages and project isolation; search escapes SQL wildcards', async () => {
    const first = await writer.createCable(1, cableInput(), 1), other = cableInput(); other.content.label = '002%Кабель';
    const second = await writer.createCable(1, other, 1); await writer.createCable(2, cableInput(), 1);
    const page = await reader.list(1, 'cable', { limit: 1, offset: 1 });
    expect(page).toMatchObject({ total: 2, limit: 1, offset: 1 }); expect(page.items.map(item => item.id)).toEqual([second.id]);
    expect((await reader.list(1, 'cable', { q: '%' })).items.map(item => item.id)).toEqual([second.id]);
    expect(await reader.list(1, 'cable', { q: 'несуществующий' })).toMatchObject({ total: 0, items: [] });
    const coreId = await firstCore(first.id), point = await writer.createPoint(1, { requestKey: randomUUID(), content: { kind: 'device', deviceId: 101, label: '01', description: null } }, 1);
    const edge = await writer.createConnection(1, { requestKey: randomUUID(), content: { kind: 'core', coreId, fromPointId: point.id, toPointId: null, description: null, sharing: { kind: 'exclusive' } } }, 1);
    expect((await reader.list(1, 'connection', { q: '001-Кабель', cableId: first.id, pointId: point.id })).items.map(item => item.id)).toEqual([edge.id]);
    expect((await reader.list(1, 'cable', { deviceId: 101 })).items.map(item => item.id)).toEqual([first.id]);
    expect(await reader.list(2, 'cable', { deviceId: 101 })).toMatchObject({ items: [], total: 0 });
    await expect(reader.list(2, 'core', {}, first.id)).rejects.toMatchObject({ code: 'WIRING_ENTITY_NOT_FOUND' });
    await expect(reader.list(1, 'core', {})).rejects.toMatchObject({ code: 'WIRING_CABLE_REQUIRED' });
    await expect(reader.list(1, 'cable', { limit: 101 })).rejects.toThrow();
  });
});
