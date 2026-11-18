import { signalNatureLabels, signalReviewLabels } from '../contracts/signalInstances';
import ExcelJS from 'exceljs';
import { Document, Packer, Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell, WidthType, Footer, PageNumber } from 'docx';
import { Sequelize } from 'sequelize';
import { deviceLabels, deviceShape, kipLabels, kipShape, zraLabels, zraShape } from '../contracts/devices';
import { projectExportSchema, type ExportPreview, type ProjectExportInput, signalExportLabels, type SignalExportColumn } from '../contracts/exports';
import { ApiError } from '../errors/ApiError';
import { ProjectDeviceReader, type ProjectExportSnapshot, type ExportAssignment } from './ProjectDeviceReader';
import { exportPdfRenderer, type PdfRenderer } from './ExportPdfRenderer';
const types=['AI','AO','DI','DO'] as const;
const common=Object.keys(deviceShape).filter(field=>field!=='parentDeviceReferenceId');
const categoryNames:Record<string,string>={kip:'КИП',zra:'ЗРА',unknown:'Без категории'};
const text=(value:unknown)=>value===null||value===undefined||value===''?'—':String(value);
const display=(field:string,value:unknown)=>field==='dataCategory'?categoryNames[String(value)]??text(value):text(value);
const escape=(value:unknown)=>text(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]!));
const htmlHead=(title:string)=>`<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src 'none'"><title>${escape(title)}</title><style>/* EMBED_FONT */body{font:10pt Engineering,sans-serif;color:#101828;line-height:1.35}h1{font-size:20pt;margin:0 0 8mm}h2{font-size:15pt;margin:7mm 0 3mm;overflow-wrap:anywhere}h3{font-size:11pt;margin:5mm 0 2mm}p{margin:0 0 3mm;white-space:pre-wrap;overflow-wrap:anywhere}.meta{color:#475467;font-size:9pt;margin-bottom:6mm}.release-data{display:block;margin-top:1mm}table{width:100%;border-collapse:collapse;table-layout:fixed;margin:2mm 0 5mm}thead{display:table-header-group}th,td{border:1px solid #d0d5dd;padding:2mm;vertical-align:top;white-space:pre-wrap;overflow-wrap:anywhere}th{background:#f2f4f7;text-align:left}tr{break-inside:avoid}h1,h2,h3{break-after:avoid}.questionnaire+ .questionnaire{break-before:page}.specs td:first-child{width:32%;color:#344054}.signals{font-size:8pt}.long-note{break-inside:auto}</style></head><body>`;
const tableHtml=(headers:string[],rows:unknown[][],className='')=>`<table class="${className}">${className==='specs'?'<colgroup><col style="width:32%"><col style="width:68%"></colgroup>':''}<thead><tr>${headers.map(header=>`<th>${escape(header)}</th>`).join('')}</tr></thead><tbody>${rows.map(row=>`<tr${row.some(value=>String(value??'').length>1500)?' class="long-note"':''}>${row.map(cell=>`<td>${escape(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
const summaryRows=(snapshot:ProjectExportSnapshot)=>types.map(type=>[type,snapshot.signalCounts[type]]);
function signalValue(row:ProjectExportSnapshot['devices'][number],assignment:ExportAssignment,column:SignalExportColumn){
  if(column==='device')return row.device.posDesignation;
  if(column==='deviceType'||column==='systemCode')return row.device[column];
  if(column==='plc')return row.kip?.plc||row.zra?.plc||row.device.plcType||null;
  return assignment[column];
}
function sheet(workbook:ExcelJS.Workbook,name:string,headers:string[],rows:unknown[][],widths?:number[]) {
  const ws=workbook.addWorksheet(name,{views:[{state:'frozen',ySplit:1}]});
  ws.columns=headers.map((header,index)=>({header,key:String(index),width:widths?.[index]??28}));
  for(const cells of rows)ws.addRow(cells.map(value=>value===undefined?null:value));
  ws.getRow(1).font={bold:true,color:{argb:'FF101828'}};ws.getRow(1).fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFF2F4F7'}};ws.getRow(1).alignment={vertical:'middle',wrapText:true};ws.getRow(1).height=32;
  ws.eachRow((row,index)=>{if(index>1){row.alignment={vertical:'top',wrapText:true};row.eachCell(cell=>{if(typeof cell.value==='string')cell.numFmt='@';});}});
  ws.autoFilter={from:{row:1,column:1},to:{row:Math.max(1,ws.rowCount),column:headers.length}};
  ws.pageSetup={orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:0,printTitlesRow:'1:1'};
}
function questionnaireFields(snapshot:ProjectExportSnapshot,index:number,assignments:ExportAssignment[]){
  const row=snapshot.devices[index],device=row.device as unknown as Record<string,unknown>;
  const general=common.map(field=>[deviceLabels[field],display(field,device[field])]);
  const parameters=row.device.dataCategory==='kip'?Object.keys(kipShape).map(field=>[kipLabels[field],text(row.kip?.[field])]):row.device.dataCategory==='zra'?Object.keys(zraShape).map(field=>[zraLabels[field],text(row.zra?.[field])]):[];
  return{row,general,parameters,signals:assignments.map(assignment=>[assignment.name,assignment.type,assignment.count])};
}
const cell=(value:unknown)=>new TableCell({children:text(value).split(/\r?\n/).map(line=>new Paragraph({text:line,spacing:{after:50},widowControl:true}))});
const table=(headers:string[],rows:unknown[][])=>new Table({width:{size:100,type:WidthType.PERCENTAGE},columnWidths:headers.length===2?[3266,6940]:[6106,1500,2600],margins:{top:80,bottom:80,left:100,right:100},rows:[new TableRow({tableHeader:true,children:headers.map(value=>new TableCell({shading:{fill:'F2F4F7'},children:[new Paragraph({children:[new TextRun({text:value,bold:true})]})]}))}),...rows.map(row=>new TableRow({children:row.map(cell)}))]});
export interface ReleaseReportContext {
  number: number;
  name: string;
  createdAt: string;
  snapshotSha256: string;
  template: { id: string; name: string; version: number };
}
function reportMetadata(release: ReleaseReportContext, snapshot: ProjectExportSnapshot): Array<[string, string]> {
  return [
    ['Выпуск', `№${release.number} · ${release.name}`],
    ['Выпуск зафиксирован (UTC)', release.createdAt],
    ['Область выпуска', snapshot.scope.mode === 'all' ? 'Все позиции выпуска' : `Выбрано позиций: ${snapshot.devices.length}`],
    ['Шаблон', `${release.template.name} · ${release.template.id} · версия ${release.template.version}`],
    ['SHA-256 снимка', release.snapshotSha256],
  ];
}
export class ProjectExports {
  private reader:ProjectDeviceReader;
  constructor(database:Sequelize,private readonly pdf:PdfRenderer=exportPdfRenderer){this.reader=new ProjectDeviceReader(database);}
  async preview(projectId:number,input:ProjectExportInput):Promise<ExportPreview>{const parsed=projectExportSchema.parse(input),snapshot=await this.reader.exportSnapshot(projectId,parsed.scope);return{project:snapshot.project,scope:snapshot.scope,devices:snapshot.devices.length,assignments:snapshot.assignments.length,signalCounts:snapshot.signalCounts};}
  async generate(projectId:number,input:ProjectExportInput){
    const parsed=projectExportSchema.parse(input),snapshot=await this.reader.exportSnapshot(projectId,parsed.scope);
    return this.renderSnapshot(snapshot, parsed);
  }
  async renderSnapshot(snapshot: ProjectExportSnapshot, parsed: ProjectExportInput, release?: ReleaseReportContext) {
    const stamp = release ? new Date(release.createdAt) : new Date();
    const releaseRows = release ? reportMetadata(release, snapshot) : [];
    const formatRow = ([key, value]: [string, string]) => `${escape(key)}: ${escape(value)}`;
    const releaseHtml = release ? `<span class="release-data">${formatRow(releaseRows[0])}<br>${
      [releaseRows[1], releaseRows[2]].map(formatRow).join(' · ')}<br>${releaseRows.slice(3).map(formatRow).join('<br>')}</span>` : '';
    if(!snapshot.devices.length)throw new ApiError(409,'EXPORT_EMPTY','В выбранной области нет устройств');
    const byDevice=new Map(snapshot.devices.map(row=>[row.device.id,row]));
    const assignmentsByDevice=new Map<number,ExportAssignment[]>();
    for(const assignment of snapshot.assignments){const rows=assignmentsByDevice.get(assignment.deviceId)??[];rows.push(assignment);assignmentsByDevice.set(assignment.deviceId,rows);}
    const stem=`${parsed.kind}-${snapshot.project.code.replace(/[^A-Za-z0-9_-]/g,'_')}-${stamp.toISOString().slice(0,10)}`;
    if(parsed.format==='xlsx'){
      const wb=new ExcelJS.Workbook();wb.creator='АСУ-Оптимизация';wb.created=stamp;if(release)wb.modified=stamp;
      if(parsed.kind==='devices'){
        sheet(wb,'Устройства',['ID',...common.map(field=>deviceLabels[field]),'Обозначение родителя',...types],snapshot.devices.map(row=>{const device=row.device as unknown as Record<string,unknown>;return[row.device.id,...common.map(field=>field==='dataCategory'?display(field,device[field]):device[field]??null),row.parentDesignation,...types.map(type=>row.device.signalCounts[type])];}));
        for(const category of ['kip','zra'] as const){const fields=Object.keys(category==='kip'?kipShape:zraShape),labels=category==='kip'?kipLabels:zraLabels;sheet(wb,category==='kip'?'КИП':'ЗРА',['ID','Обозначение',...fields.map(field=>labels[field])],snapshot.devices.filter(row=>row.device.dataCategory===category).map(row=>[row.device.id,row.device.posDesignation,...fields.map(field=>row[category]?.[field]??null)]));}
      }else{const columns=parsed.columns;sheet(wb,'Назначения сигналов',columns.map(column=>signalExportLabels[column]),snapshot.assignments.map(row=>columns.map(column=>signalValue(byDevice.get(row.deviceId)!,row,column))));}
      if(parsed.kind==='signals'){
        const detailCounts=new Map<string,number>();for(const instance of snapshot.signalInstances){const key=instance.deviceId+':'+instance.signalId;detailCounts.set(key,(detailCounts.get(key)??0)+1);}
        sheet(wb,'Экземпляры сигналов',['ID экземпляра','ID устройства','Обозначение','ID определения','Определение','Тип','Инженерное имя','Назначение','Природа','Интерфейс','Единица','Исходный диапазон','Нижняя граница','Верхняя граница','ПЛК','Проверка','Проверил (ID)','Дата проверки'],snapshot.signalInstances.map(row=>[row.id,row.deviceId,row.designation,row.signalId,row.definitionName,row.ioType,row.name,row.purpose,signalNatureLabels[row.nature],row.electricalInterface,row.measureUnit,row.rangeText,row.rangeMin,row.rangeMax,row.plc,signalReviewLabels[row.review],row.reviewedBy,row.reviewedAt]));
        sheet(wb,'Остаток детализации',['ID устройства','Обозначение','ID определения','Определение','Тип','Каноническое количество','Описано экземпляров','Без детализации'],snapshot.assignments.map(row=>{const detailed=detailCounts.get(row.deviceId+':'+row.signalId)??0;return[row.deviceId,byDevice.get(row.deviceId)!.device.posDesignation,row.signalId,row.name,row.type,row.count,detailed,row.count-detailed];}));
      }
      const scopeRows: unknown[][] = (JSON.stringify(snapshot.scope).match(/[\s\S]{1,30000}/g) ?? []).map((value, i) => [i === 0 ? 'Настройки области' : `Настройки области (${i + 1})`, value]);
      sheet(wb,'Сводка',['Тип сигнала','Количество'],summaryRows(snapshot));sheet(wb,'Область экспорта',['Поле','Значение'],[['Проект',snapshot.project.name],['Код проекта',snapshot.project.code],['Устройств',snapshot.devices.length],['Назначений сигналов',snapshot.assignments.length],['Область',snapshot.scope.mode==='all'?'Весь проект':snapshot.scope.mode==='filter'?'Результат фильтра':'Выбранные позиции'],...scopeRows,...(release ? releaseRows : [['Сформировано',stamp.toISOString()]])]);
      return{buffer:Buffer.from(await wb.xlsx.writeBuffer()),filename:stem+'.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'};
    }
    if(parsed.kind==='signals'){
      const html=htmlHead('Сигналы устройств')+`<h1>Сигналы устройств</h1><p class="meta">${escape(snapshot.project.code)} · ${escape(snapshot.project.name)}<br>Устройств: ${snapshot.devices.length}. Назначений: ${snapshot.assignments.length}.${releaseHtml}</p>`+tableHtml(['Тип сигнала','Количество'],summaryRows(snapshot))+tableHtml(parsed.columns.map(column=>signalExportLabels[column]),snapshot.assignments.map(row=>parsed.columns.map(column=>signalValue(byDevice.get(row.deviceId)!,row,column))),'signals')+'</body></html>';
      return{buffer:await this.pdf.render(html,true,parsed.columns.length>8),filename:stem+'.pdf',mimeType:'application/pdf'};
    }
    if(parsed.kind!=='questionnaire')throw new ApiError(400,'EXPORT_FORMAT_INVALID','Неподдерживаемый формат');
    if(parsed.format==='pdf'){
      let html=htmlHead('Опросные листы для закупки оборудования');
      snapshot.devices.forEach((_row,index)=>{const fields=questionnaireFields(snapshot,index,assignmentsByDevice.get(snapshot.devices[index].device.id)??[]);html+=`<section class="questionnaire"><h1>Опросный лист для закупки оборудования</h1><p class="meta">${escape(snapshot.project.code)} · ${escape(snapshot.project.name)}<br>Устройство ${index+1} из ${snapshot.devices.length}${releaseHtml}</p><h2>${escape(fields.row.device.posDesignation)}</h2><h3>Общие данные</h3>`+tableHtml(['Параметр','Значение'],fields.general,'specs');if(fields.parameters.length)html+=`<h3>Технические данные ${fields.row.device.dataCategory==='kip'?'КИП':'ЗРА'}</h3>`+tableHtml(['Параметр','Значение'],fields.parameters,'specs');html+='<h3>Назначения сигналов</h3>'+tableHtml(['Название','Тип','Количество'],fields.signals.length?fields.signals:[['Назначений нет','—','—']])+tableHtml(['Тип сигнала','Количество'],types.map(type=>[type,fields.row.device.signalCounts[type]]))+'</section>';});
      return{buffer:await this.pdf.render(html+'</body></html>',false,false),filename:stem+'.pdf',mimeType:'application/pdf'};
    }
    const children:Array<Paragraph|Table>=[];
    snapshot.devices.forEach((_row,index)=>{const fields=questionnaireFields(snapshot,index,assignmentsByDevice.get(snapshot.devices[index].device.id)??[]);children.push(new Paragraph({text:'Опросный лист для закупки оборудования',heading:HeadingLevel.TITLE,pageBreakBefore:index>0}),new Paragraph({text:`${snapshot.project.code} · ${snapshot.project.name}\nУстройство ${index+1} из ${snapshot.devices.length}`,spacing:{after:180}}),...releaseRows.map(([key,value])=>new Paragraph({text:`${key}: ${value}`})),new Paragraph({text:fields.row.device.posDesignation,heading:HeadingLevel.HEADING_1}),new Paragraph({text:'Общие данные',heading:HeadingLevel.HEADING_2}),table(['Параметр','Значение'],fields.general));if(fields.parameters.length)children.push(new Paragraph({text:`Технические данные ${fields.row.device.dataCategory==='kip'?'КИП':'ЗРА'}`,heading:HeadingLevel.HEADING_2}),table(['Параметр','Значение'],fields.parameters));children.push(new Paragraph({text:'Назначения сигналов',heading:HeadingLevel.HEADING_2}),table(['Название','Тип','Количество'],fields.signals.length?fields.signals:[['Назначений нет','—','—']]),table(['Тип сигнала','Количество'],types.map(type=>[type,fields.row.device.signalCounts[type]])));});
    const doc=new Document({creator:'АСУ-Оптимизация',title:'Опросные листы для закупки оборудования',styles:{default:{document:{run:{font:'Arial',size:20},paragraph:{spacing:{after:100}}}},paragraphStyles:[{id:'Title',name:'Title',basedOn:'Normal',run:{color:'000000',size:36,bold:true},paragraph:{spacing:{after:180},keepNext:true}},{id:'Heading1',name:'Heading 1',basedOn:'Normal',run:{color:'000000',size:28,bold:true},paragraph:{spacing:{before:180,after:120},keepNext:true}},{id:'Heading2',name:'Heading 2',basedOn:'Normal',run:{color:'000000',size:22,bold:true},paragraph:{spacing:{before:180,after:100},keepNext:true}}]},sections:[{properties:{page:{size:{width:11906,height:16838},margin:{top:850,bottom:1000,left:850,right:850}}},footers:{default:new Footer({children:[new Paragraph({alignment:'center',children:[new TextRun({children:[PageNumber.CURRENT,' / ',PageNumber.TOTAL_PAGES],size:18,color:'667085'})]})]})},children}]});
    return{buffer:await Packer.toBuffer(doc),filename:stem+'.docx',mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'};
  }
}
const instances=new WeakMap<Sequelize,ProjectExports>();
export function projectExports(database:Sequelize){let service=instances.get(database);if(!service){service=new ProjectExports(database);instances.set(database,service);}return service;}
