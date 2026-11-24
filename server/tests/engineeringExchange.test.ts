import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { planEngineeringExchange } from '../src/services/EngineeringExchangePlan';
import { engineeringExchangeFile } from '../src/services/EngineeringExchangeFiles';

const controller = { id: '327f1003-62ed-49fc-b7c2-2808a792c4af', name: 'Станция 1', model: null, cabinet: 'Шкаф 01' };
const input = { controllerId: controller.id, family: 's7_1200', wordType: 'INT', dwordType: 'REAL' } as const;
const project = { id: 1, code: 'P-001', name: 'Проект & схема' };
const row = (number: number, type: 'AI' | 'AO' | 'DI' | 'DO', address: string | null) => ({
  controllerId: controller.id, instanceId: 'ecc7d318-e966-4431-8c4c-' + String(number).padStart(12, '0'),
  deviceId: 100 + number, designation: '000' + number, signalName: 'Расход & <поток>', type, address,
  review: 'checked' as const,
});
const stamp = new Date('2026-11-24T08:00:00.000Z');

it('validates S7 areas, limits and overlapping ranges while preserving original physical traces', () => {
  const rows = [row(1, 'AI', '%EW0004'), row(2, 'DI', '%I005.1'), row(3, 'AO', 'QD1022'),
    row(4, 'DO', 'E0.1'), row(5, 'DO', 'A0.7'), row(6, 'AI', null), row(7, 'AI', '%IW4.1'),
    { ...row(8, 'AI', 'ID008'), review: 'unchecked' as const }];
  const plan = planEngineeringExchange(project, null, controller, rows, input);
  expect(plan.rows.map(item => item.issue)).toEqual([
    'overlap', 'overlap', 'range', 'direction', null, 'missing_address', 'invalid_address', null,
  ]);
  expect(plan.rows[4]).toMatchObject({ designation: '0005', address: 'A0.7', logicalAddress: '%Q0.7', dataType: 'BOOL' });
  expect(plan.rows[7]).toMatchObject({ logicalAddress: '%ID8', dataType: 'REAL', review: 'unchecked' });
  expect(plan.exportable).toBe(2);
  expect(plan.unreviewed).toBe(1);
  expect(planEngineeringExchange(project, null, controller, rows, input).fingerprint).toBe(plan.fingerprint);
  expect(planEngineeringExchange(project, null, controller, [...rows, row(9, 'DI', 'I1.1')], input).fingerprint).not.toBe(plan.fingerprint);
});

it('writes real workbook cells and independent PLCopen declarations with the same tag and source text', async () => {
  const plan = planEngineeringExchange(project, null, controller,
    [row(1, 'AI', '%IW008'), row(2, 'DO', '%Q0.7'), row(3, 'DI', null)], input);
  const files = await Promise.all((['eplan', 'tia', 'masterscada'] as const).map(format => engineeringExchangeFile(plan, format, stamp)));
  const eplan = new ExcelJS.Workbook(), tia = new ExcelJS.Workbook();
  await eplan.xlsx.load(files[0].buffer as unknown as ArrayBuffer);
  await tia.xlsx.load(files[1].buffer as unknown as ArrayBuffer);
  expect(tia.worksheets.map(sheet => sheet.name)).toEqual(['PLCTags', 'TagTableProperties']);
  expect(tia.worksheets[0].getCell('D2').value).toBe('%IW8');
  expect(tia.worksheets[0].getCell('H2').value).toBe(false);
  expect(tia.worksheets[0].rowCount).toBe(3);
  expect(eplan.worksheets[0].getCell('C2').value).toBe('IW8');
  expect(eplan.worksheets[0].getCell('D2').value).toContain('0001 · Расход & <поток>');
  const identifier = tia.worksheets[0].getCell('A2').value;
  expect(eplan.worksheets[0].getCell('A2').value).toBe(identifier);
  const scada = files[2].buffer.toString('utf8');
  expect(scada).toContain(`<variable name="${identifier}">`);
  expect(scada).toContain('Расход &amp; &lt;поток&gt;');
  expect(scada).not.toContain('address=');
  expect(scada).not.toContain('%IW8');
});

it('makes the TIA importer version discoverable as a text property of the XLSX package', async () => {
  const plan = planEngineeringExchange(project, null, controller, [row(1, 'AI', '%IW008')], input);
  const file = await engineeringExchangeFile(plan, 'tia', stamp);
  const zip = await JSZip.loadAsync(file.buffer, { checkCRC32: true });
  const properties = zip.file('docProps/custom.xml');
  expect(properties).not.toBeNull();
  expect(await properties!.async('string')).toContain('name="TIA_Version"><vt:lpwstr>1.0</vt:lpwstr>');
  expect(await zip.file('[Content_Types].xml')!.async('string')).toContain(
    'PartName="/docProps/custom.xml" ContentType="application/vnd.openxmlformats-officedocument.custom-properties+xml"',
  );
  const relationships = await zip.file('_rels/.rels')!.async('string');
  expect(relationships).toContain(
    'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties" Target="docProps/custom.xml"',
  );
  const ids = [...relationships.matchAll(/\bId="([^"]+)"/g)].map(match => match[1]);
  expect(new Set(ids).size).toBe(ids.length);
});
