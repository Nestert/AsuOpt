import ExcelJS from 'exceljs';
import { format as formatCell } from 'ssf';
import { TextDecoder } from 'util';
import { ApiError } from '../errors/ApiError';
import { ImportParseInput, ImportSourceRow, ImportTable } from '../contracts/imports';

const MAX_ROWS=10000,MAX_COLUMNS=200,MAX_CELL=10000;
const invalid=(message:string)=>new ApiError(400,'IMPORT_FILE_INVALID',message);
function check(rows:ImportSourceRow[]) {
  if(rows.length>MAX_ROWS+10000)throw invalid('В файле слишком много строк');
  for(const row of rows) {
    if(row.values.length>MAX_COLUMNS)throw invalid(`Строка ${row.rowNumber}: не более ${MAX_COLUMNS} колонок`);
    if(row.values.some(value=>value.length>MAX_CELL))row.errors.push(`Значение длиннее ${MAX_CELL} символов`);
  }
}
/** RFC 4180 cells remain strings; row numbers refer to physical source lines. */
export function parseImportCsv(text:string,delimiter:string):ImportSourceRow[] {
  const rows:ImportSourceRow[]=[];
  let cells:string[]=[],cell='',quoted=false,closed=false,line=1,start=1;
  const finishCell=()=>{cells.push(cell);cell='';closed=false;};
  const finishRow=()=>{finishCell();rows.push({rowNumber:start,values:cells,errors:[]});cells=[];if(rows.length>MAX_ROWS+10000)throw invalid('В файле слишком много строк');};
  text=text.replace(/^\uFEFF/,'');
  for(let i=0;i<text.length;i++) {
    const char=text[i];
    if(quoted) {
      if(char==='"') {if(text[i+1]==='"'){cell+='"';i++;}else{quoted=false;closed=true;}}
      else {cell+=char;if(char==='\n')line++;else if(char==='\r'&&text[i+1]!=='\n')line++;}
    } else if(char==='"') {if(cell||closed)throw invalid(`Строка ${line}: кавычка внутри неэкранированного поля`);quoted=true;}
    else if(char===delimiter)finishCell();
    else if(char==='\n'||char==='\r') {finishRow();if(char==='\r'&&text[i+1]==='\n')i++;line++;start=line;}
    else {if(closed)throw invalid(`Строка ${line}: символы после закрывающей кавычки`);cell+=char;}
  }
  if(quoted)throw invalid(`Строка ${start}: незакрытое поле в кавычках`);
  if(cells.length||cell||closed)finishRow();
  check(rows);return rows;
}
function cellText(cell:ExcelJS.Cell):{value:string;error?:string;number?:number} {
  if(cell.value===null||cell.value===undefined)return{value:''};
  let value=cell.value;
  if(typeof value==='object'&&('formula' in value||'sharedFormula' in value)) {
    if(value.result===undefined)return{value:'',error:'Формула без сохранённого результата'};
    value=value.result;
  }
  if(typeof value==='object'&&'error' in value)return{value:'',error:`Ошибка Excel: ${value.error}`};
  if(typeof value==='number') {
    if(!Number.isFinite(value))return{value:'',error:'Недопустимое число Excel'};
    if(Number.isInteger(value)&&!Number.isSafeInteger(value))return{value:'',error:'Число Excel превышает точность; сохраните обозначение текстом'};
    try{return{value:formatCell(cell.numFmt||'General',value,{date1904:cell.worksheet.workbook.properties.date1904}),number:value};}catch{return{value:'',error:'Неподдерживаемый числовой формат Excel'};}
  }
  if(value instanceof Date)return{value:value.toISOString()};
  if(typeof value==='object'&&'richText' in value)return{value:value.richText.map(part=>part.text).join('')};
  if(typeof value==='object'&&'text' in value)return{value:String(value.text)};
  return{value:String(value)};
}
/** Reject oversized archives before ExcelJS inflates worksheet XML. */
export function checkImportArchive(source:Buffer):void {
  let end=-1;
  for(let at=source.length-22;at>=Math.max(0,source.length-65557);at--)if(source.readUInt32LE(at)===0x06054b50&&at+22+source.readUInt16LE(at+20)===source.length){end=at;break;}
  if(end<0)throw invalid('XLSX не содержит корректный ZIP-каталог');
  const count=source.readUInt16LE(end+10),bytes=source.readUInt32LE(end+12),offset=source.readUInt32LE(end+16);
  if(source.readUInt16LE(end+4)||source.readUInt16LE(end+6)||count!==source.readUInt16LE(end+8)||count>2000||offset+bytes>end)throw invalid('Неподдерживаемый ZIP-каталог XLSX');
  let at=offset,total=0;
  for(let i=0;i<count;i++) {
    if(at+46>offset+bytes||source.readUInt32LE(at)!==0x02014b50)throw invalid('Повреждён ZIP-каталог XLSX');
    const flags=source.readUInt16LE(at+8),method=source.readUInt16LE(at+10),size=source.readUInt32LE(at+24);
    if(flags&1||![0,8].includes(method)||size===0xffffffff)throw invalid('Зашифрованный или неподдерживаемый XLSX');
    total+=size;if(total>64*1024*1024)throw invalid('Распакованный XLSX превышает 64 МБ');
    at+=46+source.readUInt16LE(at+28)+source.readUInt16LE(at+30)+source.readUInt16LE(at+32);
  }
  if(at!==offset+bytes)throw invalid('Повреждён ZIP-каталог XLSX');
}
export async function parseImportFile(source:Buffer,format:'csv'|'xlsx',options:ImportParseInput):Promise<{sheets:string[];table:ImportTable}> {
  let rows:ImportSourceRow[],sheets:string[]=[],sheet:string|null=null;
  if(format==='csv') {
    let text:string;try{text=new TextDecoder(options.encoding,{fatal:true}).decode(source);}catch{throw invalid('Не удалось прочитать файл в выбранной кодировке');}
    rows=parseImportCsv(text,options.delimiter);
  } else {
    checkImportArchive(source);
    const workbook=new ExcelJS.Workbook();
    try{await workbook.xlsx.load(source);}catch{throw invalid('Не удалось прочитать XLSX');}
    sheets=workbook.worksheets.map(value=>value.name);
    const selected=options.sheet?workbook.getWorksheet(options.sheet):workbook.worksheets.find(sheet=>sheet.getRow(options.headerRow).hasValues)??workbook.worksheets[0];
    if(!selected)throw invalid('Выбранный лист отсутствует');
    sheet=selected.name;rows=[];
    if(selected.rowCount>MAX_ROWS+10000||selected.columnCount>MAX_COLUMNS)throw invalid('Лист превышает допустимое число строк или колонок');
    selected.eachRow({includeEmpty:true},row=>{
      const values:string[]=[],errors:string[]=[],numbers:Record<number,number>={};
      for(let index=1;index<=selected.columnCount;index++) {const result=cellText(row.getCell(index));values.push(result.value);if(result.error)errors.push(`Колонка ${index}: ${result.error}`);if(result.number!==undefined)numbers[index-1]=result.number;}
      rows.push({rowNumber:row.number,values,errors,...(Object.keys(numbers).length?{numbers}:{})});
    });
    check(rows);
  }
  const headerIndex=rows.findIndex(row=>row.rowNumber===options.headerRow),header=rows[headerIndex];
  if(!header||!header.values.some(value=>value.trim()))throw invalid('Строка заголовков отсутствует или пуста');
  if(header.errors.length)throw invalid(`Ошибки заголовков: ${header.errors.join('; ')}`);
  const data=rows.slice(headerIndex+1);
  if(data.length>MAX_ROWS)throw invalid(`Не более ${MAX_ROWS} строк данных за один импорт`);
  for(const row of data)if(row.values.length>header.values.length)row.errors.push('Число ячеек превышает число колонок заголовка');
  return{sheets,table:{sheet,headers:header.values,rows:data,warnings:[]}};
}
