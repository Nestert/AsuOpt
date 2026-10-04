import fs from 'fs';
import os from 'os';
import path from 'path';
import express from 'express';
import request from 'supertest';
import ExcelJS from 'exceljs';
import { randomUUID } from 'crypto';
import { QueryTypes, Sequelize } from 'sequelize';
import { projectFixture } from './fixtures/projects';
import { runVersionedMigrations } from '../src/migrations/runner';
import { deviceImports, DeviceImports } from '../src/services/DeviceImports';
import { ImportHistory } from '../src/services/ImportHistory';
import { importParseSchema, importPreviewSchema } from '../src/contracts/imports';
import { importHistoryQuerySchema } from '../src/contracts/importHistory';
import { createProjectV2Router } from '../src/routes/projectV2Routes';
import { errorHandler } from '../src/middleware/errorHandler';
import { attachRequestContext } from '../src/middleware/requestContext';
import { ProjectCopyService } from '../src/services/ProjectCopyService';
import { DatabaseMaintenance } from '../src/services/DatabaseMaintenance';
jest.mock('../src/middleware/auth',()=>({authenticateToken:(req:express.Request,res:express.Response,next:express.NextFunction)=>{if(req.headers.authorization==='Bearer user'){req.user={id:1,role:'user',username:'engineer',email:'engineer@test'};next();}else res.status(401).end();}}));
const config=importPreviewSchema.parse({parse:{},category:'kip',mapping:{'device.posDesignation':0,'device.deviceType':1,'device.description':2},reconcile:true});
describe('import profiles, history, reconciliation and retention',()=>{
  let database:Sequelize,imports:DeviceImports,history:ImportHistory,directory:string;
  const select=(sql:string)=>database.query(sql,{type:QueryTypes.SELECT});
  const upload=(body='Позиция;Тип;Описание\n0002;Датчик;Новая',name='Приборы.csv',project=1,user=1)=>imports.upload(project,name,Buffer.from(body),user,importParseSchema.parse({}));
  beforeEach(async()=>{directory=fs.mkdtempSync(path.join(os.tmpdir(),'asuopt-import-history-'));database=await projectFixture(path.join(directory,'test.sqlite'));await runVersionedMigrations(database);imports=deviceImports(database);history=new ImportHistory(database);await database.query('CREATE TABLE users(id INTEGER PRIMARY KEY,username TEXT,email TEXT,password TEXT,role TEXT,is_active INTEGER,created_at TEXT,updated_at TEXT)');await database.query("INSERT INTO users(id,username,email,password,role,is_active,created_at,updated_at) VALUES(1,'engineer','engineer@test','synthetic','user',1,'2026-01-01','2026-01-01'),(2,'other','other@test','synthetic','user',1,'2026-01-01','2026-01-01')");});
  afterEach(async()=>{await imports.queue.stop();await database.close();fs.rmSync(directory,{recursive:true,force:true});});
  it('saves checked settings, remaps reordered columns by their exact names, and still requires preview',async()=>{
    const file=await upload();await imports.preview(1,file.session.id,config);
    const profile=await history.saveProfile(1,{name:'КИП · 001',sessionId:file.session.id},1);
    expect(profile.config).toEqual(config);expect(profile.columns[0]).toEqual({field:'device.posDesignation',index:0,header:'Позиция'});
    const reordered=await upload('Описание;Позиция;Тип\nКириллица;0003;Датчик');
    const resolved=await history.resolveProfile(1,profile.id,reordered.session.id);expect(resolved.mapping).toEqual({'device.posDesignation':1,'device.deviceType':2,'device.description':0});
    expect(await select("SELECT id FROM device_references WHERE posDesignation='0003'")).toEqual([]);
    expect((await imports.preview(1,reordered.session.id,resolved)).items[0]).toMatchObject({designation:'0003',status:'create'});
  });
  it('rejects absent, repeated and empty profile headings, and mismatched formats',async()=>{
    const file=await upload();await imports.preview(1,file.session.id,config);const profile=await history.saveProfile(1,{name:'Профиль',sessionId:file.session.id},1);
    const missing=await upload('Позиция;Тип;Другой\n0003;Датчик;x');await expect(history.resolveProfile(1,profile.id,missing.session.id)).rejects.toMatchObject({code:'IMPORT_PROFILE_COLUMNS',fieldErrors:{'device.description':['Нет колонки: Описание']}});
    const duplicate=await upload('Позиция;Тип;Описание;Описание\n0003;Датчик;x;y');await expect(history.resolveProfile(1,profile.id,duplicate.session.id)).rejects.toMatchObject({code:'IMPORT_PROFILE_COLUMNS'});
    await imports.preview(1,duplicate.session.id,config);await expect(history.saveProfile(1,{name:'Неоднозначный',sessionId:duplicate.session.id},1)).rejects.toMatchObject({code:'IMPORT_PROFILE_HEADERS_AMBIGUOUS'});
    const blank=await upload('Позиция;Тип;\n0004;Датчик;x');await imports.preview(1,blank.session.id,config);await expect(history.saveProfile(1,{name:'Пустой',sessionId:blank.session.id},1)).rejects.toMatchObject({code:'IMPORT_PROFILE_HEADERS_AMBIGUOUS'});
    const book=new ExcelJS.Workbook();book.addWorksheet('КИП').addRows([['Позиция','Тип','Описание'],['0003','Датчик','x']]);const xlsx=await imports.upload(1,'a.xlsx',Buffer.from(await book.xlsx.writeBuffer()),1,importParseSchema.parse({}));await expect(history.resolveProfile(1,profile.id,xlsx.session.id)).rejects.toMatchObject({code:'IMPORT_PROFILE_FORMAT'});
  });
  it('guards concurrent updates, unique names, project and archived profiles',async()=>{
    const file=await upload();await imports.preview(1,file.session.id,config);const first=await history.saveProfile(1,{name:'Первый',sessionId:file.session.id},1);
    await history.saveProfile(1,{name:'Второй',sessionId:file.session.id},1);
    await expect(history.saveProfile(1,{name:'Первый',sessionId:file.session.id},1)).rejects.toMatchObject({code:'IMPORT_PROFILE_NAME_EXISTS'});
    const updated=await history.saveProfile(1,{name:'Новый',sessionId:file.session.id,expectedUpdatedAt:first.updatedAt},2,first.id);expect(updated.updatedAt).not.toBe(first.updatedAt);expect(updated.createdBy).toBe('engineer');
    await expect(history.saveProfile(1,{name:'Старая правка',sessionId:file.session.id,expectedUpdatedAt:first.updatedAt},1,first.id)).rejects.toMatchObject({code:'IMPORT_PROFILE_STALE'});
    await expect(history.resolveProfile(2,first.id,file.session.id)).rejects.toMatchObject({code:'IMPORT_PROFILE_NOT_FOUND'});
    await database.query("UPDATE projects SET status='archived' WHERE id=1");expect((await history.profiles(1)).total).toBe(2);await expect(history.saveProfile(1,{name:'Архив',sessionId:file.session.id},1)).rejects.toMatchObject({code:'PROJECT_ARCHIVED'});
  });
  it('searches filename, author and dates with literal wildcard characters and paginates without BLOBs',async()=>{
    const a=await upload(undefined,'0001_Приборы.csv'),b=await upload(undefined,'0001XПриборы.csv',1,2);await upload(undefined,'Чужой.csv',2);
    await database.query("UPDATE import_sessions SET created_at='2026-02-01T12:00:00.000Z' WHERE id=:id",{replacements:{id:a.session.id}});
    const all=await history.list(1,importHistoryQuerySchema.parse({limit:1}));expect(all.total).toBe(2);expect(all.items).toHaveLength(1);expect(all.items[0]).not.toHaveProperty('source');
    const found=await history.list(1,importHistoryQuerySchema.parse({q:'0001_',author:'engineer',from:'2026-02-01T00:00:00.000Z',to:'2026-02-01T23:59:59.999Z'}));expect(found.items.map(row=>row.id)).toEqual([a.session.id]);
    expect((await history.list(1,importHistoryQuerySchema.parse({author:'other'}))).items.map(row=>row.id)).toEqual([b.session.id]);
    expect(importHistoryQuerySchema.safeParse({from:'2026-02-02T00:00:00.000Z',to:'2026-02-01T00:00:00.000Z'}).success).toBe(false);
  });
  it('reports category-scoped missing positions and preserves them after apply',async()=>{
    await database.query("INSERT INTO device_references(project_id,posDesignation,deviceType,dataCategory) VALUES(1,'0004','Клапан','zra'),(2,'0005','Датчик','kip')");
    const file=await upload();const preview=await imports.preview(1,file.session.id,config),missing=await imports.reconciliation(1,file.session.id,1,0);
    expect(missing).toMatchObject({added:1,changed:0,total:1,items:[{deviceId:101,designation:'0001',deviceType:'Датчик'}]});
    await imports.apply(1,file.session.id,{previewToken:preview.previewToken,requestKey:randomUUID(),excludeErrorRows:false});await imports.queue.processNext();expect((await imports.report(1,file.session.id)).job.status).toBe('completed');expect(await select('SELECT id FROM device_references WHERE id=101')).toEqual([{id:101}]);
  });
  it('includes missing-position changes in reconciliation token and never treats invalid rows as absent',async()=>{
    const file=await upload('Позиция;Тип;Описание\n0001;;x');const checked=await imports.preview(1,file.session.id,config);expect((await imports.reconciliation(1,file.session.id)).total).toBe(0);
    await database.query("INSERT INTO device_references(project_id,posDesignation,deviceType,dataCategory) VALUES(1,'0006','Датчик','kip')");
    await expect(imports.apply(1,file.session.id,{previewToken:checked.previewToken,requestKey:randomUUID(),excludeErrorRows:true})).rejects.toMatchObject({code:'IMPORT_PREVIEW_STALE'});
    expect(await select("SELECT id FROM device_references WHERE posDesignation='0006'")).toHaveLength(1);
  });
  it('clears source/preview explicitly, protects busy imports, and preserves receipts and reports even in archive',async()=>{
    const file=await upload();const checked=await imports.preview(1,file.session.id,config),input={previewToken:checked.previewToken,requestKey:randomUUID(),excludeErrorRows:false},job=await imports.apply(1,file.session.id,input);
    await expect(history.retire(1,file.session.id,{id:1,role:'user'})).rejects.toMatchObject({code:'IMPORT_SOURCE_BUSY'});
    await imports.queue.processNext();const before=await imports.report(1,file.session.id,true);await history.retire(1,file.session.id,{id:1,role:'user'});
    expect(await select('SELECT length(source) bytes,preview,preview_token FROM import_sessions')).toEqual([{bytes:0,preview:null,preview_token:null}]);
    await expect(imports.analyze(1,file.session.id,importParseSchema.parse({}))).rejects.toMatchObject({code:'IMPORT_SOURCE_RETIRED'});
    await expect(imports.preview(1,file.session.id,config)).rejects.toMatchObject({code:'IMPORT_SOURCE_RETIRED'});
    await expect(imports.apply(1,file.session.id,{...input,requestKey:randomUUID()})).rejects.toMatchObject({code:'IMPORT_SOURCE_RETIRED'});
    expect((await imports.report(1,file.session.id,true)).result).toEqual(before.result);
    await database.query("UPDATE projects SET status='archived' WHERE id=1");expect(await imports.apply(1,file.session.id,input)).toEqual(job);
    expect((await history.list(1,importHistoryQuerySchema.parse({}))).items[0]).toMatchObject({sourceAvailable:false,hasPreview:false,status:'completed'});
    const book=new ExcelJS.Workbook();await book.xlsx.load(await history.xlsx(1,file.session.id,job.jobId));expect(book.getWorksheet('Строки')!.getCell('B2').value).toBe('0002');
  });
  it('limits source clearing to author/admin and project, including idle drafts',async()=>{
    const file=await upload();await expect(history.retire(1,file.session.id,{id:2,role:'user'})).rejects.toMatchObject({code:'IMPORT_SOURCE_FORBIDDEN'});
    await expect(history.retire(2,file.session.id,{id:1,role:'admin'})).rejects.toMatchObject({code:'IMPORT_NOT_FOUND'});
    const cleared=await history.retire(1,file.session.id,{id:2,role:'admin'});expect(await history.retire(1,file.session.id,{id:1,role:'user'})).toEqual(cleared);
    const remaining=await upload();await database.query("UPDATE projects SET status='archived' WHERE id=1");await expect(history.retire(1,remaining.session.id,{id:1,role:'admin'})).rejects.toMatchObject({code:'PROJECT_ARCHIVED'});
  });
  it('exports physical rows, text leading zeros, errors and actual application as plain XLSX cells',async()=>{
    const file=await upload('Позиция;Тип;Описание\n0001;Датчик;"=1+1\nвторая строка"\n;Датчик;ошибка\n0003;Датчик;ноль');const checked=await imports.preview(1,file.session.id,config);const job=await imports.apply(1,file.session.id,{previewToken:checked.previewToken,requestKey:randomUUID(),excludeErrorRows:true});
    await expect(history.xlsx(1,file.session.id,job.jobId)).rejects.toMatchObject({code:'IMPORT_REPORT_PENDING'});await imports.queue.processNext();const book=new ExcelJS.Workbook();await book.xlsx.load(await history.xlsx(1,file.session.id,job.jobId));const rows=book.getWorksheet('Строки')!;
    expect(rows.getCell('A2').value).toBe(2);expect(rows.getCell('A3').value).toBe(4);expect(rows.getCell('B2').value).toBe('0001');expect(rows.getCell('D2').value).toBe('Да');expect(rows.getCell('D3').value).toBe('Нет');expect(String(rows.getCell('F3').value)).toContain('обозначение');expect(rows.getCell('G2').type).toBe(ExcelJS.ValueType.String);
  });
  it('copies profiles with new IDs and independent settings and includes them in maintenance tokens',async()=>{
    await database.query('DELETE FROM document_versions');const file=await upload();await imports.preview(1,file.session.id,config);const profile=await history.saveProfile(1,{name:'Источник',sessionId:file.session.id},1);
    const copy=await new ProjectCopyService(database,directory).copy(1,{name:'Копия',code:'COPY-IMPORT'},1),copied=await history.profiles(copy.projectId);
    expect(copied.total).toBe(1);expect(copied.items[0].id).not.toBe(profile.id);expect(copied.items[0].config).toEqual(profile.config);expect((await history.list(copy.projectId,importHistoryQuerySchema.parse({}))).total).toBe(0);
    const maintenance=new DatabaseMaintenance(database,directory),old=await maintenance.preview({action:'project_delete',projectId:copy.projectId});
    await database.query("UPDATE import_profiles SET name='Независимый' WHERE project_id=:projectId",{replacements:{projectId:copy.projectId}});expect((await history.profiles(1)).items[0].name).toBe('Источник');
    await expect(maintenance.apply({scope:{action:'project_delete',projectId:copy.projectId},previewToken:old.previewToken,confirmation:old.confirmation,requestKey:randomUUID()},1)).rejects.toMatchObject({code:'MAINTENANCE_CHANGED'});
    expect(await select('PRAGMA foreign_key_check')).toEqual([]);
  });
  it('authenticates new routes, validates exact confirmation and downloads authorized reports',async()=>{
    const app=express();app.use(express.json());app.use(attachRequestContext);app.use('/api/v2/projects',createProjectV2Router(database,directory));app.use(errorHandler);const prefix='/api/v2/projects/1/imports',auth={Authorization:'Bearer user'};
    await request(app).get(prefix).expect(401);await request(app).get(prefix+'/profiles').set(auth).expect(200);const file=await upload();const preview=await imports.preview(1,file.session.id,config);
    const saved=await request(app).post(prefix+'/profiles').set(auth).send({name:'API',sessionId:file.session.id}).expect(201);
    await request(app).post(prefix+'/profiles/'+saved.body.id+'/resolve').set(auth).send({sessionId:file.session.id}).expect(200);
    const job=await imports.apply(1,file.session.id,{previewToken:preview.previewToken,requestKey:randomUUID(),excludeErrorRows:false});await imports.queue.processNext();
    await request(app).get(prefix+'/'+file.session.id+'/jobs/'+job.jobId+'/report.xlsx').expect(401);
    const download=await request(app).get(prefix+'/'+file.session.id+'/jobs/'+job.jobId+'/report.xlsx').set(auth).expect(200);expect(download.headers['content-type']).toContain('spreadsheetml');
    await request(app).post(prefix+'/'+file.session.id+'/retire').set(auth).send({confirmation:'да'}).expect(400);
    await request(app).post(prefix+'/'+file.session.id+'/retire').set(auth).send({confirmation:'УДАЛИТЬ ИСХОДНИК',actorId:2}).expect(400);
    await request(app).post(prefix+'/'+file.session.id+'/retire').set(auth).send({confirmation:'УДАЛИТЬ ИСХОДНИК'}).expect(200);
  });
});
