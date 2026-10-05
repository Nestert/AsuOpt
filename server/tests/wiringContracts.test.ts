import { cableCreateSchema, cablePatchSchema, cableCoreContentSchema, conductorSharingSchema, wiringPointCreateSchema, wiringPointPatchSchema, wireConnectionCreateSchema, wireConnectionPatchSchema, wiringCircuitCreateSchema, wiringCircuitPatchSchema, wiringDeleteApplySchema, wiringExportSchema } from '../src/contracts/wiring';

const uuid = (n: number) => 'a9999999-9999-4999-8999-' + String(n).padStart(12, '0');
const requestKey = uuid(1), expectedUpdatedAt = '2026-10-05T00:00:00.000Z';
const cable = { label: '00001_Кабель', manufacturer: null, article: '0000123', description: '  Исходное описание\nЭкран  ', lengthM: null, lengthSource: null };
const core = { label: '01', kind: 'core' as const, color: null, sectionMm2: null, description: null };
const ends = { fromPointId: uuid(2), toPointId: null, sharing: { kind: 'exclusive' as const }, description: null };

describe('wiring contracts', () => {
  test('retains leading zeros, unknown dimensions and original notes without generating cores', () => {
    const value = cableCreateSchema.parse({ requestKey, content: cable, cores: [core, { ...core, label: 'ЭКР', kind: 'screen' }] });
    expect(value.content).toEqual(cable); expect(value.cores.map(row => row.label)).toEqual(['01', 'ЭКР']);
    expect(cableCreateSchema.parse({ requestKey, content: cable, cores: [] }).cores).toEqual([]);
    expect(cableCreateSchema.parse({ requestKey, content: { ...cable, lengthM: 0 }, cores: [] }).content.lengthM).toBe(0);
    expect(cableCreateSchema.safeParse({ requestKey, content: { ...cable, lengthM: -1 }, cores: [] }).success).toBe(false);
    expect(cableCoreContentSchema.safeParse({ ...core, sectionMm2: 0 }).success).toBe(false);
  });
  test('rejects duplicate normalized core labels and non-finite supplied dimensions', () => {
    expect(cableCreateSchema.safeParse({ requestKey, content: cable, cores: [core, { ...core, label: ' 01 ' }] }).success).toBe(false);
    expect(cableCoreContentSchema.safeParse({ ...core, sectionMm2: Infinity }).success).toBe(false);
    expect(cableCreateSchema.safeParse({ requestKey, content: { ...cable, lengthM: NaN }, cores: [] }).success).toBe(false);
  });
  test('a sparse cable edit neither clears metadata nor replaces physical core identities', () => {
    expect(cablePatchSchema.parse({ requestKey, expectedUpdatedAt, changes: { label: '00002' } }).changes).toEqual({ label: '00002' });
    expect(cablePatchSchema.safeParse({ requestKey, expectedUpdatedAt, changes: { cores: [] } }).success).toBe(false);
    expect(cablePatchSchema.safeParse({ requestKey, expectedUpdatedAt, changes: {} }).success).toBe(false);
  });
  test('requires an explicit reason for a shared conductor and preserves its original text', () => {
    expect(conductorSharingSchema.safeParse({ kind: 'shared', reason: ' \n ' }).success).toBe(false);
    expect(conductorSharingSchema.safeParse({ kind: 'exclusive', reason: 'Implicit sharing' }).success).toBe(false);
    expect(conductorSharingSchema.parse({ kind: 'shared', reason: '  Общее питание\nпо схеме  ' })).toEqual({ kind: 'shared', reason: '  Общее питание\nпо схеме  ' });
  });
  test('device contacts use canonical numeric references; other point kinds require their exact owner', () => {
    expect(wiringPointCreateSchema.parse({ requestKey, content: { kind: 'device', deviceId: 17, label: '0001', description: null } }).content).toEqual({ kind: 'device', deviceId: 17, label: '0001', description: null });
    expect(wiringPointCreateSchema.safeParse({ requestKey, content: { kind: 'device', deviceId: uuid(17), label: '01', description: null } }).success).toBe(false);
    expect(wiringPointCreateSchema.safeParse({ requestKey, content: { kind: 'terminal', stripId: uuid(3), channelId: uuid(4), label: '01', description: null } }).success).toBe(false);
    expect(wiringPointPatchSchema.safeParse({ requestKey, expectedUpdatedAt, changes: { deviceId: 18 } }).success).toBe(false);
  });
  test('keeps a missing conductor end explicit and disallows moving a core identity through patch', () => {
    const connection = wireConnectionCreateSchema.parse({ requestKey, content: { kind: 'core', coreId: uuid(3), ...ends } });
    expect(connection.content.toPointId).toBeNull();
    expect(wireConnectionCreateSchema.safeParse({ requestKey, content: { kind: 'core', coreId: uuid(3), ...ends, toPointId: undefined } }).success).toBe(false);
    expect(wireConnectionPatchSchema.safeParse({ kind: 'core', requestKey, expectedUpdatedAt, changes: { coreId: uuid(4) } }).success).toBe(false);
    expect(wireConnectionPatchSchema.parse({ kind: 'core', requestKey, expectedUpdatedAt, changes: { toPointId: null } }).changes).toEqual({ toPointId: null });
  });
  test('supports common circuits and rejects duplicate UUIDs without changing signal quantities', () => {
    const content = { label: '0001_Общее питание', kind: 'power', description: null, instanceIds: [uuid(2), uuid(3)], connectionIds: [uuid(4)] };
    expect(wiringCircuitCreateSchema.parse({ requestKey, content }).content).toEqual(content);
    expect(wiringCircuitCreateSchema.safeParse({ requestKey, content: { ...content, connectionIds: [uuid(4), uuid(4).toUpperCase()] } }).success).toBe(false);
    expect(wiringCircuitPatchSchema.parse({ requestKey, expectedUpdatedAt, changes: { label: '0002' } }).changes).toEqual({ label: '0002' });
    expect(wiringCircuitCreateSchema.safeParse({ requestKey, content: { ...content, count: 2 } }).success).toBe(false);
  });
  test('rejects caller-supplied project ownership and requires reviewed deletion and a complete export scope', () => {
    expect(cableCreateSchema.safeParse({ requestKey, content: cable, cores: [], projectId: 2 }).success).toBe(false);
    const deletion = { requestKey, expectedUpdatedAt, previewToken: 'a'.repeat(64), confirmation: 'УДАЛИТЬ ОБЪЕКТ ПРОВОДКИ' };
    expect(wiringDeleteApplySchema.parse(deletion)).toEqual(deletion);
    expect(wiringDeleteApplySchema.safeParse({ ...deletion, confirmation: 'delete' }).success).toBe(false);
    expect(wiringExportSchema.safeParse({ scope: { mode: 'selected', deviceIds: [] } }).success).toBe(false);
    expect(wiringExportSchema.parse({ scope: { mode: 'selected', deviceIds: [17, 18] } }).scope).toEqual({ mode: 'selected', deviceIds: [17, 18] });
  });
});
