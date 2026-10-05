import fs from 'fs';
import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';
import { QueryTypes, Sequelize } from 'sequelize';
import { engineeringFixture } from './fixtures/engineering';
import { WiringWriter } from '../src/services/WiringWriter';
import { WiringReader } from '../src/services/WiringReader';
import { WiringDeletion } from '../src/services/WiringDeletion';
import { SignalInstances } from '../src/services/SignalInstances';
import type { WiringDeletePreview } from '../src/contracts/wiring';

describe('explicit wiring deletion and dependency fingerprint', () => {
  let database: Sequelize, directory: string, writer: WiringWriter, reader: WiringReader, deletion: WiringDeletion;
  beforeEach(async () => { directory = fs.mkdtempSync(path.join(os.tmpdir(), 'asuopt-wire-delete-')); database = await engineeringFixture(path.join(directory, 'db.sqlite')); writer = new WiringWriter(database); reader = new WiringReader(database); deletion = new WiringDeletion(database); });
  afterEach(async () => { await database.close(); fs.rmSync(directory, { recursive: true, force: true }); });
  const apply = (preview: WiringDeletePreview) => ({ requestKey: randomUUID(), expectedUpdatedAt: preview.expectedUpdatedAt, previewToken: preview.previewToken, confirmation: 'УДАЛИТЬ ОБЪЕКТ ПРОВОДКИ' as const });
  const select = (sql: string) => database.query(sql, { type: QueryTypes.SELECT });
  const cable = () => writer.createCable(1, { requestKey: randomUUID(), content: { label: '001-Кабель', manufacturer: null, article: null, description: null, lengthM: null, lengthSource: null }, cores: [{ label: '01', kind: 'core', color: null, sectionMm2: null, description: null }] }, 1);
  const jumper = () => writer.createConnection(1, { requestKey: randomUUID(), content: { kind: 'jumper', label: '01', article: null, sectionMm2: null, fromPointId: null, toPointId: null, description: null, sharing: { kind: 'exclusive' } } }, 1);
  test('deletes cable and explicitly previewed free cores; one operation and repeat-safe result survive archive', async () => {
    const entity = await cable(), preview = await deletion.preview(1, 'cable', entity.id, { expectedUpdatedAt: entity.updatedAt });
    expect(preview).toMatchObject({ allowed: true, affected: { cable: 1, core: 1, connection: 0, circuit: 0 } });
    const input = apply(preview), result = await deletion.remove(1, 'cable', entity.id, input, 1);
    expect(await select('SELECT * FROM wire_cables')).toEqual([]); expect(await select('SELECT * FROM wire_cores')).toEqual([]);
    expect(await select("SELECT COUNT(*) total,COUNT(DISTINCT operation_id) operations FROM wire_audit_events WHERE action='delete'")).toEqual([{ total: 2, operations: 1 }]);
    await database.query("UPDATE projects SET status='archived' WHERE id=1");
    expect(await deletion.remove(1, 'cable', entity.id, input, 1)).toEqual(result);
    await expect(deletion.remove(1, 'cable', entity.id, { ...input, requestKey: randomUUID() }, 1)).rejects.toMatchObject({ code: 'PROJECT_ARCHIVED' });
  });
  test('new core invalidates existing parent preview even though cable version did not change', async () => {
    const entity = await cable(), preview = await deletion.preview(1, 'cable', entity.id, { expectedUpdatedAt: entity.updatedAt });
    await writer.createCore(1, entity.id, { requestKey: randomUUID(), content: { label: '02', kind: 'core', color: null, sectionMm2: null, description: null } }, 1);
    await expect(deletion.remove(1, 'cable', entity.id, apply(preview), 1)).rejects.toMatchObject({ code: 'WIRING_PREVIEW_STALE' });
    expect(await reader.get(1, 'cable', entity.id)).toMatchObject({ cores: 2 });
    expect(await select("SELECT * FROM wire_audit_events WHERE action='delete'")).toEqual([]);
  });
  test('used core, cable and point are blocked without silently clearing physical endpoints', async () => {
    const entity = await cable(), [core] = await database.query<{ id: string }>('SELECT id FROM wire_cores', { type: QueryTypes.SELECT });
    const point = await writer.createPoint(1, { requestKey: randomUUID(), content: { kind: 'device', deviceId: 101, label: '01', description: null } }, 1);
    const edge = await writer.createConnection(1, { requestKey: randomUUID(), content: { kind: 'core', coreId: core.id, fromPointId: point.id, toPointId: null, description: null, sharing: { kind: 'exclusive' } } }, 1);
    const coreDto = await reader.get(1, 'core', core.id);
    for (const [kind, item] of [['cable', entity], ['core', coreDto], ['point', point]] as const) {
      const preview = await deletion.preview(1, kind, item.id, { expectedUpdatedAt: item.updatedAt }); expect(preview.allowed).toBe(false);
      await expect(deletion.remove(1, kind, item.id, apply(preview), 1)).rejects.toMatchObject({ code: 'WIRING_ENTITY_IN_USE' });
    }
    expect(await reader.get(1, 'connection', edge.id)).toMatchObject({ fromPointId: point.id, coreId: core.id });
    await expect(deletion.preview(2, 'point', point.id, { expectedUpdatedAt: point.updatedAt })).rejects.toMatchObject({ code: 'WIRING_ENTITY_NOT_FOUND' });
  });
  test('circuit deletion removes its explicit links and preserves physical conductor', async () => {
    const edge = await jumper(), circuit = await writer.createCircuit(1, { requestKey: randomUUID(), content: { label: '01', kind: 'power', description: null, connectionIds: [edge.id], instanceIds: [] } }, 1);
    const used = await deletion.preview(1, 'connection', edge.id, { expectedUpdatedAt: edge.updatedAt }); expect(used).toMatchObject({ allowed: false, affectedCircuitIds: [circuit.id] });
    const preview = await deletion.preview(1, 'circuit', circuit.id, { expectedUpdatedAt: circuit.updatedAt }); expect(preview).toMatchObject({ allowed: true, affected: { circuit: 1, connection: 1 } });
    const updatedEdge = await writer.updateConnection(1, edge.id, { kind: 'jumper', requestKey: randomUUID(), expectedUpdatedAt: edge.updatedAt, changes: { description: 'Уточнено' } }, 1);
    await expect(deletion.remove(1, 'circuit', circuit.id, apply(preview), 1)).rejects.toMatchObject({ code: 'WIRING_PREVIEW_STALE' });
    const fresh = await deletion.preview(1, 'circuit', circuit.id, { expectedUpdatedAt: circuit.updatedAt }); await deletion.remove(1, 'circuit', circuit.id, apply(fresh), 1);
    expect(await reader.get(1, 'connection', edge.id)).toMatchObject({ description: 'Уточнено', circuits: 0 });
    const free = await deletion.preview(1, 'connection', edge.id, { expectedUpdatedAt: updatedEdge.updatedAt }); expect(free.allowed).toBe(true);
    expect(await select('PRAGMA foreign_key_check')).toEqual([]);
  });
  test('late parent delete failure rolls back child deletions, audit and receipt', async () => {
    const entity = await cable(), preview = await deletion.preview(1, 'cable', entity.id, { expectedUpdatedAt: entity.updatedAt }), tables = ['wire_cables', 'wire_cores', 'wire_audit_events', 'engineering_operation_results'], before = new Map<string, unknown>();
    for (const table of tables) before.set(table, await select('SELECT * FROM ' + table));
    await database.query("CREATE TRIGGER fail_cable_delete BEFORE DELETE ON wire_cables BEGIN SELECT RAISE(ABORT,'synthetic late failure'); END");
    await expect(deletion.remove(1, 'cable', entity.id, apply(preview), 1)).rejects.toThrow();
    for (const table of tables) expect(await select('SELECT * FROM ' + table)).toEqual(before.get(table));
    expect(await select('PRAGMA foreign_key_check')).toEqual([]);
  });
  test('free strip deletion previews and records removal of its independent points', async () => {
    const strip = await writer.createStrip(1, { requestKey: randomUUID(), content: { label: '001-XT', cabinetId: null, location: null, description: null } }, 1);
    const point = await writer.createPoint(1, { requestKey: randomUUID(), content: { kind: 'terminal', stripId: strip.id, label: '01', description: null } }, 1);
    const preview = await deletion.preview(1, 'strip', strip.id, { expectedUpdatedAt: strip.updatedAt });
    expect(preview).toMatchObject({ allowed: true, affected: { strip: 1, point: 1, connection: 0 } });
    await deletion.remove(1, 'strip', strip.id, apply(preview), 1);
    await expect(reader.get(1, 'point', point.id)).rejects.toMatchObject({ code: 'WIRING_ENTITY_NOT_FOUND' });
    expect(await select("SELECT COUNT(*) total FROM wire_audit_events WHERE action='delete'")).toEqual([{ total: 2 }]);
    expect(await select('PRAGMA foreign_key_check')).toEqual([]);
  });
  test('linked signal edits invalidate circuit preview without changing counts or physical identity', async () => {
    const signals = new SignalInstances(database), input = { deviceId: 101, signalId: 11, count: 1, nature: 'physical' as const }, detailPreview = await signals.preview(1, input);
    const detailed = await signals.detail(1, { ...input, requestKey: randomUUID(), previewToken: detailPreview.previewToken }, 1), instanceId = detailed.instanceIds[0];
    const circuit = await writer.createCircuit(1, { requestKey: randomUUID(), content: { label: 'Сигнал 01', kind: 'signal', description: null, connectionIds: [], instanceIds: [instanceId] } }, 1);
    const preview = await deletion.preview(1, 'circuit', circuit.id, { expectedUpdatedAt: circuit.updatedAt }), instance = await signals.get(1, instanceId), before = await select('SELECT * FROM device_signals ORDER BY id');
    await signals.update(1, instanceId, { expectedUpdatedAt: instance.updatedAt, changes: { name: 'Уточнённое имя' } }, 1);
    await expect(deletion.remove(1, 'circuit', circuit.id, apply(preview), 1)).rejects.toMatchObject({ code: 'WIRING_PREVIEW_STALE' });
    const fresh = await deletion.preview(1, 'circuit', circuit.id, { expectedUpdatedAt: circuit.updatedAt }); await deletion.remove(1, 'circuit', circuit.id, apply(fresh), 1);
    expect(await signals.get(1, instanceId)).toMatchObject({ name: 'Уточнённое имя' });
    expect(await select('SELECT * FROM device_signals ORDER BY id')).toEqual(before);
  });
});
