import express from 'express';
import request from 'supertest';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { Sequelize } from 'sequelize';
import { legacyFixture } from './fixtures/legacyDevices';
import { runVersionedMigrations } from '../src/migrations/runner';
import { ProjectExports } from '../src/services/ProjectExports';
import { ProjectDeviceReader } from '../src/services/ProjectDeviceReader';
import { ProjectDeviceWriter } from '../src/services/ProjectDeviceWriter';
import { projectExportSchema } from '../src/contracts/exports';
import { createProjectV2Router } from '../src/routes/projectV2Routes';
import { createExportCompatibility } from '../src/routes/exportCompatibility';
import { attachRequestContext } from '../src/middleware/requestContext';
import { errorHandler } from '../src/middleware/errorHandler';
jest.mock('../src/middleware/auth',()=>({authenticateToken:(req:express.Request,res:express.Response,next:express.NextFunction)=>{if(req.headers.authorization==='Bearer user'){req.user={id:1,role:'user',username:'engineer',email:'engineer@test'};next();}else res.status(401).end();}}));
const all={mode:'all' as const};
const input=(kind='devices',format='xlsx',scope:unknown=all,extra:Record<string,unknown>={})=>projectExportSchema.parse({kind,format,scope,...extra});
const workbook=async(file:{buffer:Buffer})=>{const wb=new ExcelJS.Workbook();await wb.xlsx.load(file.buffer);return wb;};
describe('canonical project exports',()=>{
 let db:Sequelize,service:ProjectExports,writer:ProjectDeviceWriter;
 const render=jest.fn(async(_html:string,_landscape:boolean,_large:boolean)=>Buffer.from('%PDF-fixture'));
 beforeEach(async()=>{render.mockClear();db=await legacyFixture();await db.query("ALTER TABLE projects ADD COLUMN code TEXT");await db.query("UPDATE projects SET code='P'||id");for(const field of ['connectionType','voltage','description'])await db.query(`ALTER TABLE signals ADD COLUMN ${field} TEXT`);await db.query('ALTER TABLE kips ADD COLUMN plc TEXT');await db.query('ALTER TABLE kips ADD COLUMN controlPoints INTEGER');await runVersionedMigrations(db);service=new ProjectExports(db,{render});writer=new ProjectDeviceWriter(db);await db.query("UPDATE kips SET plc='ПЛК КИП',controlPoints=0 WHERE deviceReferenceId=101");});
 afterEach(async()=>{await db.close();});
 const app=()=>{const app=express();app.use(attachRequestContext);app.use(express.json());app.use('/api/v2/projects',createProjectV2Router(db));app.use('/api/exports',(req,res,next)=>{req.user={id:1,role:'user',username:'engineer',email:'engineer@test'};next();},createExportCompatibility(db));app.use(errorHandler);return app;};
 it('keeps same designations in different projects independent and uses assignment totals',async()=>{
  const second=await writer.create(2,{device:{posDesignation:'0001',deviceType:'Клапан',dataCategory:'zra'},zra:{medium:'Вода'}});await writer.assignSignal(2,second.device.id,11,10);
  const first=await workbook(await service.generate(1,input()));expect(first.getWorksheet('Устройства')!.getCell('B2').value).toBe('0001');expect(first.getWorksheet('Устройства')!.rowCount).toBe(2);expect(first.getWorksheet('Сводка')!.getCell('B2').value).toBe(3);
  const other=await workbook(await service.generate(2,input()));expect(other.getWorksheet('ЗРА')!.getCell('B2').value).toBe('0001');expect(other.getWorksheet('Сводка')!.getCell('B2').value).toBe(10);
  expect((await service.preview(1,input())).signalCounts).toEqual(await new ProjectDeviceReader(db).summary(1));
 });
 it('preserves text zeros, formula-looking values, special parameters, zero quantities and out-of-scope parents',async()=>{
  const parent=await writer.create(1,{device:{posDesignation:'Система 01',deviceType:'Система',dataCategory:'unknown'}});const current=await new ProjectDeviceReader(db).detail(1,101);
  await writer.update(1,101,{expectedUpdatedAt:(current.device as unknown as {updatedAt:string|null}).updatedAt,device:{parentDeviceReferenceId:parent.device.id,description:'=HYPERLINK("https://example.test")'},clearPreviousParameters:false});
  const wb=await workbook(await service.generate(1,input('devices','xlsx',{mode:'selected',deviceIds:[101]}))),ws=wb.getWorksheet('Устройства')!;
  const headers=ws.getRow(1).values as string[];const at=(name:string)=>ws.getCell(2,headers.indexOf(name));expect(at('Обозначение').value).toBe('0001');expect(at('Обозначение').numFmt).toBe('@');expect(at('Описание').value).toBe('=HYPERLINK("https://example.test")');expect(at('Описание').type).toBe(ExcelJS.ValueType.String);expect(at('Обозначение родителя').value).toBe('Система 01');
  const kip=wb.getWorksheet('КИП')!,kipHeaders=kip.getRow(1).values as string[];expect(kip.getCell(2,kipHeaders.indexOf('Контрольные точки')).value).toBe(0);expect(kip.getCell(2,kipHeaders.indexOf('Единица измерения')).value).toBe('мА');
 });
 it('exports filter results using exactly the table predicate and order, without a page limit',async()=>{
  await writer.create(1,{device:{posDesignation:'B%_01',deviceType:'Датчик',systemCode:'SYS',dataCategory:'unknown'}});await writer.create(1,{device:{posDesignation:'B0002',deviceType:'Датчик',dataCategory:'unknown'}});
  const filter={q:'%',sort:'posDesignation' as const,order:'DESC' as const,noSystem:false};const scope={mode:'filter' as const,filter};
  const snapshot=await new ProjectDeviceReader(db).exportSnapshot(1,scope),list=await new ProjectDeviceReader(db).list(1,{...filter,limit:25,offset:0});expect(snapshot.devices.map(row=>row.device.id)).toEqual(list.items.map(row=>row.id));expect(snapshot.devices).toHaveLength(1);
  expect((await service.preview(1,input('devices','xlsx',{mode:'filter',filter:{noSystem:true,deviceType:'Датчик'}}))).devices).toBe(2);
 });
 it('rejects missing/foreign selected IDs, duplicate IDs, empty scopes and client-supplied data',async()=>{
  const other=await writer.create(2,{device:{posDesignation:'0001',deviceType:'Датчик',dataCategory:'unknown'}});
  await expect(service.generate(1,input('devices','xlsx',{mode:'selected',deviceIds:[101,other.device.id]}))).rejects.toMatchObject({code:'EXPORT_DEVICE_NOT_FOUND'});
  await expect(service.generate(1,input('devices','xlsx',{mode:'filter',filter:{q:'missing'}}))).rejects.toMatchObject({code:'EXPORT_EMPTY'});
  expect(()=>input('devices','xlsx',{mode:'selected',deviceIds:[]})).toThrow();expect(()=>input('devices','xlsx',{mode:'selected',deviceIds:[101,101]})).toThrow();expect(()=>projectExportSchema.parse({kind:'devices',format:'xlsx',scope:all,devices:[{description:'Forged'}]})).toThrow();
  expect(()=>input('devices','xlsx',{mode:'filter',filter:{sort:'id; DELETE FROM projects'}})).toThrow();
 });
 it('uses current assignments and the selected signal columns including canonical PLC parameters',async()=>{
  await writer.assignSignal(1,101,11,7);const wb=await workbook(await service.generate(1,input('signals','xlsx',all,{columns:['device','name','type','count','plc']}))),ws=wb.getWorksheet('Назначения сигналов')!;
  expect(ws.getRow(2).values).toEqual([undefined,'0001','Измерение','AI',7,'ПЛК КИП']);expect(ws.getRow(3).getCell(4).value).toBe(2);expect(wb.getWorksheet('Сводка')!.getCell('B2').value).toBe(7);
  await db.query("UPDATE projects SET status='archived' WHERE id=1");expect((await service.preview(1,input())).devices).toBe(1);expect((await service.generate(1,input())).buffer.length).toBeGreaterThan(1000);
 });
 it('escapes printable data, includes Cyrillic labels and never trusts questionnaire HTML',async()=>{
  await db.query("UPDATE device_references SET description='<img src=\"https://bad.test\" onerror=\"alert(1)\"> & 24 В' WHERE id=101");
  await service.generate(1,input('questionnaire','pdf'));const html=render.mock.calls[0][0];expect(html).toContain('&lt;img src=&quot;https://bad.test&quot;');expect(html).not.toContain('<img');expect(html).toContain('мА');expect(html).toContain('Контрольные точки');expect(html).toContain('>0<');
  await service.generate(1,input('signals','pdf',all,{columns:['device','name','count']}));expect(render.mock.calls[1][0]).toContain('Измерение');expect(render.mock.calls[1][1]).toBe(true);
 });
 it('creates editable DOCX with real text, repeated table headers and new device pages',async()=>{
  await writer.create(1,{device:{posDesignation:'0012',deviceType:'Клапан',dataCategory:'zra'},zra:{medium:'Вода'}});
  const file=await service.generate(1,input('questionnaire','docx'));const zip=await JSZip.loadAsync(file.buffer),xml=await zip.file('word/document.xml')!.async('text');
  expect(file.mimeType).toContain('wordprocessingml');expect(xml).toContain('Опросный лист для закупки оборудования');expect(xml).toContain('0001');expect(xml).toContain('0012');expect(xml).toContain('мА');expect(xml).toContain('Вода');expect(xml).toContain('w:tblHeader');expect(xml).toContain('w:pageBreakBefore');expect(xml).not.toContain('deviceReferenceId');
 });
 it('provides authorized scoped API previews, downloads and structured validation errors',async()=>{
  const http=app();await request(http).post('/api/v2/projects/1/exports/preview').send(input()).expect(401);
  const preview=await request(http).post('/api/v2/projects/1/exports/preview').set('Authorization','Bearer user').send(input()).expect(200);expect(preview.body).toMatchObject({devices:1,assignments:2,signalCounts:{AI:3,DI:2}});
  const file=await request(http).post('/api/v2/projects/1/exports').set('Authorization','Bearer user').send(input()).expect(200);expect(file.headers['content-disposition']).toContain('.xlsx');expect(file.headers['cache-control']).toBe('private, no-store');
  const invalid=await request(http).post('/api/v2/projects/1/exports').set('Authorization','Bearer user').send({kind:'signals',format:'xlsx',scope:all,columns:[]}).expect(400);expect(invalid.body.error.fieldErrors.columns).toBeDefined();expect(invalid.body.error.requestId).toBeTruthy();
  await request(http).post('/api/v2/projects/999/exports').set('Authorization','Bearer user').send(input()).expect(404);
 });
 it('adapts legacy requests to project reads and refuses absent or conflicting context',async()=>{
  const http=app();await request(http).get('/api/exports/excel').expect(400);await request(http).get('/api/exports/excel?projectId=1').expect(200);
  await request(http).post('/api/exports/signals?projectId=1').send({projectId:2}).expect(400);
  await request(http).post('/api/exports/signals?projectId=1').send({columns:'device'}).expect(400);
  await request(http).post('/api/exports/signals?projectId=1').send({columns:['device'],include_plc:'false'}).expect(400);
  await request(http).post('/api/exports/questionnaire?projectId=1').send({format:'word',devices:[{device:{id:101,description:'Forged'},kip:{measureUnit:'FAKE'}}]}).expect(200);
  await request(http).post('/api/exports/questionnaire?projectId=2').send({format:'word',devices:[{device:{id:101}}]}).expect(404);
  await db.query('DELETE FROM schema_migrations WHERE version=6');await request(http).get('/api/exports/excel?projectId=1').expect(503);
 });
 it('exports all 10000 positions and assignment counts without truncation',async()=>{
  await db.transaction(async transaction=>{for(let start=0;start<10000;start+=400){const values=Array.from({length:Math.min(400,10000-start)},(_,i)=>`('${String(start+i+100000).padStart(8,'0')}','Контроль',2,'unknown')`).join(',');await db.query(`INSERT INTO device_references(posDesignation,deviceType,project_id,dataCategory) VALUES ${values}`,{transaction});}});
  const file=await service.generate(2,input()),wb=await workbook(file);expect(wb.getWorksheet('Устройства')!.rowCount).toBe(10001);expect(wb.getWorksheet('Устройства')!.getCell('B10001').value).toBe('00109999');
 },30000);
});
