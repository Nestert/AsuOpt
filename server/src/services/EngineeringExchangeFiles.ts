import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import type { ExchangeFormat } from '../contracts/engineeringExchange';
import type { EngineeringExchangePlan } from './EngineeringExchangePlan';

const excelMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const table = 'ASUOPT';
const eplanColumns = ['Name', 'Data Type', 'Logical Address', 'Comment'];
const tiaColumns = ['Name', 'Path', 'Data Type', 'Logical Address', 'Comment', 'Hmi Visible', 'Hmi Accessible', 'Hmi Writeable'];
const tiaTypeNames = { BOOL: 'Bool', INT: 'Int', UINT: 'UInt', WORD: 'Word', REAL: 'Real', DINT: 'DInt', UDINT: 'UDInt', DWORD: 'DWord' };
const cleanXml = (value: string) => Array.from(value).filter(char => {
  const code = char.codePointAt(0)!;
  return code === 9 || code === 10 || code === 13
    || code >= 32 && code <= 0xd7ff
    || code >= 0xe000 && code <= 0xfffd
    || code >= 0x10000;
}).join('');
const escapeXml = (value: string) => cleanXml(value).replace(/[<>&"']/g, char => ({
  '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;',
})[char]!);
const comment = (row: EngineeringExchangePlan['rows'][number]) => `${row.designation} · ${row.signalName} · ${row.type}`;

function sheet(book: ExcelJS.Workbook, name: string, columns: string[], rows: ExcelJS.CellValue[][]) {
  const page = book.addWorksheet(name);
  page.columns = columns.map(header => ({ header, width: header === 'Comment' ? 58 : 23 }));
  for (const row of rows) page.addRow(row);
  page.getRow(1).font = { bold: true };
}

async function addTiaVersion(workbook: Buffer): Promise<Buffer> {
  // ExcelJS does not write custom properties. TIA reads this property from the package.
  const zip = await JSZip.loadAsync(workbook);
  const partName = 'docProps/custom.xml';
  const [types, relationships] = await Promise.all([
    zip.file('[Content_Types].xml')!.async('string'),
    zip.file('_rels/.rels')!.async('string'),
  ]);
  if (!types.endsWith('</Types>') || !relationships.endsWith('</Relationships>')) {
    throw new Error('Unexpected XLSX package metadata');
  }
  zip.file(partName, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">
  <property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="2" name="TIA_Version"><vt:lpwstr>1.0</vt:lpwstr></property>
</Properties>`);
  zip.file('[Content_Types].xml', types.replace('</Types>',
    `<Override PartName="/${partName}" ContentType="application/vnd.openxmlformats-officedocument.custom-properties+xml"/></Types>`));
  zip.file('_rels/.rels', relationships.replace('</Relationships>',
    `<Relationship Id="rIdTiaVersion" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties" Target="${partName}"/></Relationships>`));
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

function plcopen(plan: EngineeringExchangePlan, stamp: Date) {
  const vars = plan.rows.filter(row => row.issue === null).map(row =>
    `            <variable name="${escapeXml(row.tag)}"><type><${row.dataType}/></type><documentation><p xmlns="http://www.w3.org/1999/xhtml">${escapeXml(comment(row))}</p></documentation></variable>`
  ).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<project xmlns="http://www.plcopen.org/xml/tc6_0201">
  <fileHeader companyName="AsuOpt" productName="AsuOpt" productVersion="1" creationDateTime="${stamp.toISOString()}" />
  <contentHeader name="${escapeXml(plan.project.name)}" language="ru">
    <coordinateInfo>
      <fbd><scaling x="1" y="1"/></fbd>
      <ld><scaling x="1" y="1"/></ld>
      <sfc><scaling x="1" y="1"/></sfc>
    </coordinateInfo>
  </contentHeader>
  <types><dataTypes/><pous/></types>
  <instances>
    <configurations>
      <configuration name="ASUOPT">
        <resource name="ASUOPT"/>
        <globalVars name="ASUOPT">
${vars}
        </globalVars>
      </configuration>
    </configurations>
  </instances>
</project>
`;
}

export async function engineeringExchangeFile(plan: EngineeringExchangePlan, format: ExchangeFormat, stamp = new Date()) {
  const code = plan.project.code.replace(/[^A-Za-z0-9_-]/g, '_');
  const filename = `${format}-${code}-${plan.revision ? 'r' + plan.revision.number : 'current'}-${plan.controller.id.slice(0, 8)}`;
  if (format === 'masterscada') {
    return { buffer: Buffer.from(plcopen(plan, stamp)), filename: filename + '.xml', mimeType: 'application/xml' };
  }
  const book = new ExcelJS.Workbook();
  book.creator = 'AsuOpt';
  book.created = stamp;
  const rows = plan.rows.filter(row => row.issue === null);
  if (format === 'eplan') {
    sheet(book, 'Assignment list', eplanColumns, rows.map(row =>
      [row.tag, row.dataType, row.logicalAddress!.slice(1), comment(row)]));
  } else {
    sheet(book, 'PLCTags', tiaColumns, rows.map(row =>
      [row.tag, table, tiaTypeNames[row.dataType!], row.logicalAddress, comment(row), false, false, false]));
    sheet(book, 'TagTableProperties', ['Path', 'BelongsToUnit', 'Accessibility'], [[table]]);
  }
  const workbook = Buffer.from(await book.xlsx.writeBuffer());
  return { buffer: format === 'tia' ? await addTiaVersion(workbook) : workbook, filename: filename + '.xlsx', mimeType: excelMime };
}
