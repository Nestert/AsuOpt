import fs from 'fs';
import os from 'os';
import path from 'path';
import { Sequelize } from 'sequelize';
import { engineeringFixture } from './fixtures/engineering';
import { ProjectDeviceReader, DeviceListOptions } from '../src/services/ProjectDeviceReader';
import { ProjectDeviceWriter } from '../src/services/ProjectDeviceWriter';
import { engineeringConditionsSchema, queryFacetSchema } from '../src/contracts/deviceFilters';
import { exportFilterSchema } from '../src/contracts/exports';

describe('engineering predicates shared by project lists, facets and exports', () => {
  let directory: string, database: Sequelize, reader: ProjectDeviceReader, writer: ProjectDeviceWriter;
  beforeEach(async () => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'asuopt-filters-'));
    database = await engineeringFixture(path.join(directory, 'fixture.sqlite'));
    reader = new ProjectDeviceReader(database); writer = new ProjectDeviceWriter(database);
    await writer.update(1, 101, { expectedUpdatedAt: null, device: { cabinetName: 'Ш-01', lineNumber: 'L001' }, kip: { manufacturer: 'Завод 100%', article: '00123', unitArea: 'Участок 1', plc: 'PLC-1' }, clearPreviousParameters: false });
  });
  afterEach(async () => { await database.close(); fs.rmSync(directory, { recursive: true }); });
  const options = (extra: Partial<DeviceListOptions>): DeviceListOptions => ({ limit: 50, offset: 0, sort: 'posDesignation', order: 'ASC', ...extra });
  const ids = async (filter: Partial<DeviceListOptions>) => {
    const list = await reader.list(1, options(filter));
    const exported = await reader.exportSnapshot(1, { mode: 'filter', filter: exportFilterSchema.parse(filter) });
    expect(exported.devices.map(row => row.device.id)).toEqual(list.items.map(row => row.id));
    expect(list.total).toBe(list.items.length);
    return list.items.map(row => row.id);
  };
  it('preserves leading zeros, scopes parameter filters and treats LIKE metacharacters literally', async () => {
    await writer.create(1, { device: { posDesignation: 'Z001', deviceType: 'Клапан', dataCategory: 'zra' }, zra: { nominalDiameter: '100' } });
    await writer.create(2, { device: { posDesignation: '0001', deviceType: 'Датчик', dataCategory: 'kip', cabinetName: 'Ш-01' }, kip: { manufacturer: 'Завод 100%', article: '00123' } });
    expect(await ids({ conditions: [{ field: 'kip.article', operator: 'equals', value: '00123' }, { field: 'kip.manufacturer', operator: 'contains', value: '100%' }] })).toEqual([101]);
    expect(await ids({ conditions: [{ field: 'kip.manufacturer', operator: 'contains', value: '_' }] })).toEqual([]);
    expect(await ids({ conditions: [{ field: 'kip.scale', operator: 'empty' }] })).toEqual([101]);
    const list = await reader.list(1, options({}));
    expect(list.items[0].parameters?.kip).toMatchObject({ article: '00123' });
  });
  it('uses assignments and document links without multiplying devices or counts', async () => {
    expect(await ids({ hasSignals: true, hasDocuments: false })).toEqual([101]);
    expect(await ids({ hasSignals: false })).toEqual([]);
    await database.query("INSERT INTO device_document_links(project_id,device_id,document_id,role,created_at,updated_at) VALUES(1,101,5,'passport','2026-01-01','2026-01-01'),(1,101,5,'drawing','2026-01-01','2026-01-01')");
    expect(await ids({ hasDocuments: true })).toEqual([101]);
    expect((await reader.list(1, options({ hasDocuments: true }))).items[0].signalCounts).toEqual({ AI: 3, AO: 0, DI: 2, DO: 0 });
  });
  it('groups and filters normalized cabinets, lines, areas and PLCs identically', async () => {
    await writer.create(1, { device: { posDesignation: 'Z001', deviceType: 'Клапан', dataCategory: 'zra', cabinetName: '   ', plcType: 'Fallback' }, zra: { unitArea: 'Участок 2' } });
    expect(await reader.facets(1, 'cabinet')).toEqual([{ field: 'cabinet', value: null, count: 1 }, { field: 'cabinet', value: 'Ш-01', count: 1 }]);
    for (const field of ['cabinet', 'line', 'area', 'plc'] as const) for (const group of await reader.facets(1, field)) expect((await ids({ facet: { field, value: group.value } })).length).toBe(group.count);
    expect(await reader.facets(1, 'plc')).toEqual([{ field: 'plc', value: 'Fallback', count: 1 }, { field: 'plc', value: 'PLC-1', count: 1 }]);
  });
  it('rejects SQL identifiers, extra fields and malformed direct URL values', async () => {
    expect(engineeringConditionsSchema.safeParse([{ field: 'device.id);DROP TABLE projects;--', operator: 'empty' }]).success).toBe(false);
    expect(queryFacetSchema.safeParse('{broken').success).toBe(false);
    expect(exportFilterSchema.safeParse({ conditions: [{ field: 'kip.article', operator: 'equals', value: '00123', sql: 'DROP' }] }).success).toBe(false);
    await expect(reader.facets(1, 'DROP')).rejects.toThrow();
  });
});
