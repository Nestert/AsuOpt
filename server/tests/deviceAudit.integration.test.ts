import fs from 'fs';
import os from 'os';
import path from 'path';
import { QueryTypes, Sequelize } from 'sequelize';
import { engineeringFixture } from './fixtures/engineering';
import { ProjectDeviceWriter } from '../src/services/ProjectDeviceWriter';
import { DeviceAudit } from '../src/services/DeviceAudit';
import { batchPreviewSchema } from '../src/contracts/devices';

describe('transactional device history and safe inverse batch operations', () => {
  let directory: string, database: Sequelize, writer: ProjectDeviceWriter, audit: DeviceAudit;
  const actor = { actorId: 77, requestId: 'trusted-session-request', source: 'api' };
  beforeEach(async () => { directory = fs.mkdtempSync(path.join(os.tmpdir(), 'asuopt-audit-')); database = await engineeringFixture(path.join(directory, 'fixture.sqlite')); writer = new ProjectDeviceWriter(database); audit = new DeviceAudit(database); });
  afterEach(async () => { await database.close(); fs.rmSync(directory, { recursive: true }); });
  const batch = (ids: number[] = [101]) => batchPreviewSchema.parse({ deviceIds: ids, changes: { device: { description: { operation: 'set', value: 'Проверено' } }, kip: { manufacturer: { operation: 'set', value: 'Завод' } } } });
  async function apply(ids: number[] = [101]) { const input = batch(ids), preview = await writer.previewBatch(1, input); await writer.applyBatch(1, input, preview.previewToken, actor); return (await audit.list(1, 101)).items[0].operationId; }
  it('records trustworthy before/after fields, signals, overrides and deletion without retaining unrelated data', async () => {
    const created = await writer.create(1, { device: { posDesignation: '0002', deviceType: 'Датчик', dataCategory: 'kip' }, kip: { article: '00123' } }, actor);
    const id = created.device.id;
    await writer.assignSignal(1, id, 11, 8, actor); await writer.unassignSignal(1, id, 11, actor);
    const events = await audit.list(1, id);
    expect(events.items.map(event => event.action)).toEqual(['unassign', 'assign', 'create']);
    expect(events.items[0]).toMatchObject({ actorId: 77, requestId: 'trusted-session-request', source: 'api', before: { signals: [{ signalId: 11, count: 8, source: 'manual' }] }, after: { signals: [], overrides: [11] } });
    expect(events.items[2].after?.kip?.article).toBe('00123');
    expect(JSON.stringify(events)).not.toMatch(/password|token|extra|storage_path/);
    await writer.remove(1, id, events.items[0].after!.updatedAt, actor);
    expect((await audit.list(1, id)).items[0]).toMatchObject({ action: 'remove', after: null });
    await expect(audit.list(2, id)).rejects.toMatchObject({ code: 'DEVICE_NOT_FOUND' });
  });
  it('rolls back data and all prior history events when a batch or its audit write fails', async () => {
    const second = await writer.create(1, { device: { posDesignation: '0002', deviceType: 'Датчик', dataCategory: 'kip' } }, actor);
    await database.query(`CREATE TRIGGER reject_audit BEFORE INSERT ON device_audit_events WHEN NEW.device_id=${second.device.id} AND NEW.action='batch' BEGIN SELECT RAISE(ABORT,'reject audit'); END`);
    await expect(apply([101, second.device.id])).rejects.toThrow();
    expect((await audit.list(1, 101)).total).toBe(0);
    const [device] = await database.query<{ description: string }>('SELECT description FROM device_references WHERE id=101', { type: QueryTypes.SELECT });
    expect(device.description).toBe('Кириллица');
  });
  it('previews and reverses the entire original batch, preserving unrelated edits and manual assignments', async () => {
    const second = await writer.create(1, { device: { posDesignation: '0002', deviceType: 'Датчик', dataCategory: 'kip' } }, actor), operation = await apply([101, second.device.id]);
    let detail = (await audit.list(1, 101)).items[0].after!;
    await writer.update(1, 101, { expectedUpdatedAt: detail.updatedAt, device: { cabinetName: 'Ш-02' }, clearPreviousParameters: false }, actor);
    const preview = await writer.previewInverse(1, operation);
    expect(preview.total).toBe(2); expect(preview.items[0].fields.map(field => field.field)).toEqual(['description', 'manufacturer']);
    await writer.applyInverse(1, operation, preview.previewToken, actor);
    detail = (await audit.list(1, 101)).items[0].after!;
    expect(detail.device).toMatchObject({ description: 'Кириллица', cabinetName: 'Ш-02' });
    expect(detail.kip?.manufacturer).toBeNull(); expect(detail.signals.map(signal => signal.count)).toEqual([3, 2]);
    await expect(writer.previewInverse(1, operation)).rejects.toMatchObject({ code: 'AUDIT_ALREADY_REVERSED' });
    await expect(writer.previewInverse(2, operation)).rejects.toMatchObject({ code: 'AUDIT_OPERATION_NOT_FOUND' });
  });
  it('detects edited target fields and invalidates a preview when subsequent changes occur', async () => {
    const operation = await apply(), preview = await writer.previewInverse(1, operation), current = (await audit.list(1, 101)).items[0].after!;
    await writer.update(1, 101, { expectedUpdatedAt: current.updatedAt, device: { cabinetName: 'Unrelated' }, clearPreviousParameters: false }, actor);
    await expect(writer.applyInverse(1, operation, preview.previewToken, actor)).rejects.toMatchObject({ code: 'AUDIT_PREVIEW_STALE' });
    const latest = (await audit.list(1, 101)).items[0].after!;
    await writer.update(1, 101, { expectedUpdatedAt: latest.updatedAt, device: { description: 'Более новые данные' }, clearPreviousParameters: false }, actor);
    await expect(writer.previewInverse(1, operation)).rejects.toMatchObject({ code: 'AUDIT_FIELD_CHANGED' });
  });
  it('blocks inverse writes on archives and does not claim physical deletion is reversible', async () => {
    const operation = await apply(); await database.query("UPDATE projects SET status='archived' WHERE id=1");
    await expect(writer.previewInverse(1, operation)).rejects.toMatchObject({ code: 'PROJECT_ARCHIVED' });
    expect((await audit.list(1, 101)).total).toBe(1);
  });
});
