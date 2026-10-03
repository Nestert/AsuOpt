import ExcelJS from 'exceljs';
import { importParseSchema } from '../src/contracts/imports';
import { checkImportArchive, parseImportCsv, parseImportFile } from '../src/services/ImportFileParser';

describe('import file parsing without identity coercion',()=>{
  it('preserves BOM, zeros, quoted delimiters, escaped quotes and physical row numbers',()=>{
    const rows=parseImportCsv('\uFEFFПозиция;Описание\r\n0001;"24 В; ""рев.\r\n02"""\r\n0002;ОК',';');
    expect(rows[0].values).toEqual(['Позиция','Описание']);expect(rows[1].values[0]).toBe('0001');expect(rows[2].rowNumber).toBe(4);
  });
  it.each(['A;B\n1;"broken','A;B\n1;bad"quote','A;B\n1;"closed"tail'])('rejects malformed quoting: %s',text=>expect(()=>parseImportCsv(text,';')).toThrow());
  it('supports UTF-16LE and CP1251 with explicit encoding and separator',async()=>{
    const utf=await parseImportFile(Buffer.from('Позиция\tТип\n0001\tДатчик','utf16le'),'csv',importParseSchema.parse({encoding:'utf-16le',delimiter:'\t'}));
    expect(utf.table.rows[0].values).toEqual(['0001','Датчик']);
    const cp=await parseImportFile(Buffer.from([0x41,0x3b,0x42,0x0a,0x30,0x30,0x31,0x3b,0xc4,0xe0,0xf2,0xf7,0xe8,0xea]),'csv',importParseSchema.parse({encoding:'windows-1251'}));
    expect(cp.table.rows[0].values).toEqual(['001','Датчик']);
    await expect(parseImportFile(Buffer.from([0xff]),'csv',importParseSchema.parse({}))).rejects.toThrow('кодировке');
  });
  it('selects XLSX sheets, preserves displayed numeric designations and cached formula values',async()=>{
    const workbook=new ExcelJS.Workbook();workbook.addWorksheet('Первый').addRow(['Другой']);const sheet=workbook.addWorksheet('КИП');
    sheet.addRow(['Отчёт']);sheet.addRow(['Позиция','Тип','Количество']);sheet.addRow([12,'Датчик',{formula:'1+2',result:3}]);sheet.getCell('A3').numFmt='0000';
    sheet.addRow([123,'Текст',{formula:'1+2'}]);sheet.getCell('A4').numFmt='000-000';
    const bytes=Buffer.from(await workbook.xlsx.writeBuffer());
    const result=await parseImportFile(bytes,'xlsx',importParseSchema.parse({sheet:'КИП',headerRow:2}));
    expect(result.sheets).toEqual(['Первый','КИП']);expect(result.table.rows[0]).toMatchObject({rowNumber:3,values:['0012','Датчик','3'],errors:[],numbers:{0:12,2:3}});
    expect(result.table.rows[1].values[0]).toBe('000-123');expect(result.table.rows[1].errors).toContain('Колонка 3: Формула без сохранённого результата');
    await expect(parseImportFile(bytes,'xlsx',importParseSchema.parse({sheet:'Нет'}))).rejects.toThrow('лист отсутствует');
  });
  it('opens the first sheet with headers when leading worksheets are empty',async()=>{
    const workbook=new ExcelJS.Workbook();workbook.addWorksheet('Пустой');const sheet=workbook.addWorksheet('КИП');sheet.addRow(['Позиция','Тип']);sheet.addRow(['0001','Датчик']);
    const bytes=Buffer.from(await workbook.xlsx.writeBuffer());
    const parsed=await parseImportFile(bytes,'xlsx',importParseSchema.parse({}));
    expect(parsed.sheets).toEqual(['Пустой','КИП']);expect(parsed.table.sheet).toBe('КИП');expect(parsed.table.rows[0].values[0]).toBe('0001');
    await expect(parseImportFile(bytes,'xlsx',importParseSchema.parse({sheet:'Пустой'}))).rejects.toThrow('заголовков');
  });
  it('returns structural row errors and rejects limits, malformed archives and empty headers',async()=>{
    const result=await parseImportFile(Buffer.from('A;B\n001;X;extra'),'csv',importParseSchema.parse({}));expect(result.table.rows[0].errors).toContain('Число ячеек превышает число колонок заголовка');
    await expect(parseImportFile(Buffer.from('\n001;X'),'csv',importParseSchema.parse({}))).rejects.toThrow('заголовков');
    expect(()=>parseImportCsv(Array(201).fill('a').join(';'),';')).toThrow('колонок');
    await expect(parseImportFile(Buffer.from('A\n'+'x\n'.repeat(10001)),'csv',importParseSchema.parse({}))).rejects.toThrow('10000');
    expect(()=>checkImportArchive(Buffer.from('not an archive'))).toThrow('ZIP');
    const workbook=new ExcelJS.Workbook();workbook.addWorksheet('КИП').addRow(['A']);const bytes=Buffer.from(await workbook.xlsx.writeBuffer());
    const central=bytes.indexOf(Buffer.from([0x50,0x4b,0x01,0x02]));bytes.writeUInt32LE(65*1024*1024,central+24);expect(()=>checkImportArchive(bytes)).toThrow('64 МБ');
  });
});
