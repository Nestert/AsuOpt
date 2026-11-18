import fs from 'fs';
import os from 'os';
import path from 'path';
import express from 'express';
import request from 'supertest';
import ExcelJS from 'exceljs';
import { randomUUID } from 'crypto';
import { QueryTypes, Sequelize } from 'sequelize';
import { legacyFixture } from './fixtures/legacyDevices';
import { runVersionedMigrations } from '../src/migrations/runner';
import { DeviceImports } from '../src/services/DeviceImports';
import { ProjectDeviceWriter } from '../src/services/ProjectDeviceWriter';
import { importParseSchema, importPreviewSchema } from '../src/contracts/imports';
import { createProjectV2Router } from '../src/routes/projectV2Routes';
import { errorHandler } from '../src/middleware/errorHandler';
import { attachRequestContext } from '../src/middleware/requestContext';
import { createImportCompatibility } from '../src/routes/importCompatibility';

jest.mock('../src/middleware/auth',()=>({authenticateToken:(req:express.Request,res:express.Response,next:express.NextFunction)=>{if(req.headers.authorization==='Bearer user'){req.user={id:1,role:'user',username:'engineer',email:'engineer@test'};next();}else res.status(401).end();}}));
const config=importPreviewSchema.parse({parse:{},category:'kip',mapping:{'device.posDesignation':0,'device.deviceType':1,'device.description':2,'kip.measureUnit':3}});
describe('durable transactional device imports',()=>{
  let database:Sequelize,service:DeviceImports,directory:string;
  const select=(sql:string)=>database.query(sql,{type:QueryTypes.SELECT});
  const upload=(body='Позиция;Тип;Описание;Единица\n0001;Датчик;Изменено;\n0002;Датчик;Новый;бар',project=1)=>service.upload(project,'0001 Приборы.csv',Buffer.from(body),1,importParseSchema.parse({}));
  const apply=async(id:string,previewToken:string,excludeErrorRows=false,key=randomUUID())=>{const result=await service.apply(1,id,{previewToken,excludeErrorRows,requestKey:key});await service.queue.processNext();return{...result,report:await service.report(1,id,true)};};
  beforeEach(async()=>{directory=fs.mkdtempSync(path.join(os.tmpdir(),'asuopt-import-'));database=await legacyFixture(path.join(directory,'test.sqlite'));await database.query('ALTER TABLE zras ADD COLUMN fittingsCount INTEGER');await runVersionedMigrations(database);service=new DeviceImports(database);});
  afterEach(async()=>{await service.queue.stop();await database.close();fs.rmSync(directory,{recursive:true,force:true});});
  it('previews without writes, applies common and special fields atomically and preserves assignments',async()=>{
    const before=await select('SELECT * FROM device_signals'),file=await upload();expect(file.totalRows).toBe(2);expect(file.session.filename).toBe('0001 Приборы.csv');
    const preview=await service.preview(1,file.session.id,config);expect(preview.counts).toEqual({total:2,create:1,update:1,error:0,skip:0});
    expect(await select("SELECT description FROM device_references WHERE id=101")).toEqual([{description:'Кириллица'}]);
    const result=await apply(file.session.id,preview.previewToken);expect(result.report.job.status).toBe('completed');expect(result.report.result!.rows.every((row:{applied:boolean})=>row.applied)).toBe(true);
    expect(await select('SELECT measureUnit FROM kips WHERE deviceReferenceId=101')).toEqual([{measureUnit:'мА'}]);
    expect(await select("SELECT posDesignation FROM device_references WHERE posDesignation='0002'")).toEqual([{posDesignation:'0002'}]);expect(await select('SELECT * FROM device_signals')).toEqual(before);
    expect(await select('PRAGMA foreign_key_check')).toEqual([]);
  });
  it('requires explicit error-row exclusion, detects all duplicates and reports source row numbers',async()=>{
    const file=await upload('Позиция;Тип;Описание;Единица\n0002;Датчик;A;бар\n0002;Датчик;B;бар\n;Датчик;Bad;бар\n0003;Датчик;OK;бар\n;;;');
    const preview=await service.preview(1,file.session.id,config);expect(preview.counts).toEqual({total:5,create:1,update:0,error:3,skip:1});expect(preview.items[0].errors[0].message).toContain('повторяется');
    await expect(service.apply(1,file.session.id,{previewToken:preview.previewToken,requestKey:randomUUID(),excludeErrorRows:false})).rejects.toMatchObject({code:'IMPORT_ROWS_INVALID'});
    const result=await apply(file.session.id,preview.previewToken,true);expect(result.report.result!.rows.filter((row:{applied:boolean})=>row.applied).map((row:{rowNumber:number})=>row.rowNumber)).toEqual([5]);
    expect(result.report.result!.rows.filter((row:{status:string})=>row.status==='error')).toHaveLength(3);expect(await select("SELECT * FROM device_references WHERE posDesignation='0002'")).toEqual([]);
  });
  it('keeps blanks by default, clears only with explicit settings, and rejects empty required fields',async()=>{
    const file=await upload('Позиция;Тип;Описание;Единица\n0001;Датчик;;');
    const keep=await service.preview(1,file.session.id,config);expect(keep.counts.skip).toBe(1);
    const clear=await service.preview(1,file.session.id,{...config,clearEmpty:true});expect(clear.items[0].changes).toEqual(expect.arrayContaining([{field:'device.description',before:'Кириллица',after:null},{field:'kip.measureUnit',before:'мА',after:null}]));
    await apply(file.session.id,clear.previewToken);expect(await select('SELECT description FROM device_references WHERE id=101')).toEqual([{description:null}]);expect(await select('SELECT measureUnit FROM kips WHERE deviceReferenceId=101')).toEqual([{measureUnit:null}]);
    const missing=await upload('Позиция;Тип;Описание;Единица\n0001;;;');expect((await service.preview(1,missing.session.id,{...config,clearEmpty:true})).counts.error).toBe(1);
  });
  it('re-imports unchanged values as skips and never re-applies one session with another key',async()=>{
    const file=await upload(),preview=await service.preview(1,file.session.id,config),key=randomUUID();
    const first=await service.apply(1,file.session.id,{previewToken:preview.previewToken,excludeErrorRows:false,requestKey:key});
    const repeat=await service.apply(1,file.session.id,{previewToken:preview.previewToken,excludeErrorRows:false,requestKey:key});expect(repeat).toEqual(first);
    await service.queue.processNext();expect(await service.apply(1,file.session.id,{previewToken:preview.previewToken,excludeErrorRows:false,requestKey:key})).toEqual(first);
    await expect(service.apply(1,file.session.id,{previewToken:preview.previewToken,excludeErrorRows:false,requestKey:randomUUID()})).rejects.toMatchObject({code:'IMPORT_ALREADY_SUBMITTED'});
    await expect(service.apply(1,file.session.id,{previewToken:preview.previewToken,excludeErrorRows:true,requestKey:key})).rejects.toMatchObject({code:'JOB_KEY_CONFLICT'});
    const second=await upload();expect((await service.preview(1,second.session.id,config)).counts).toMatchObject({skip:2,create:0,update:0});
    expect(await select('SELECT operation_id,actor_id,source,action FROM device_audit_events ORDER BY id')).toEqual([{operation_id:first.jobId,actor_id:1,source:'import',action:'importUpdate'},{operation_id:first.jobId,actor_id:1,source:'import',action:'importCreate'}]);
  });
  it('rejects stale snapshots before scheduling and again when queued work commits',async()=>{
    const file=await upload(),preview=await service.preview(1,file.session.id,config);
    await database.query("UPDATE kips SET measureUnit='изменено' WHERE deviceReferenceId=101");
    await expect(service.apply(1,file.session.id,{previewToken:preview.previewToken,excludeErrorRows:false,requestKey:randomUUID()})).rejects.toMatchObject({code:'IMPORT_PREVIEW_STALE'});
    const fresh=await service.preview(1,file.session.id,config);await service.apply(1,file.session.id,{previewToken:fresh.previewToken,excludeErrorRows:false,requestKey:randomUUID()});
    await database.query("UPDATE device_references SET description='Чужая правка' WHERE id=101");await service.queue.processNext();
    const report=await service.report(1,file.session.id);expect(report.job.status).toBe('failed');expect(report.job.error).toContain('изменились');expect(await select("SELECT * FROM device_references WHERE posDesignation='0002'")).toEqual([]);
  });
  it('rolls back the whole batch on a parameter failure halfway through',async()=>{
    await database.query("CREATE TRIGGER fail_import BEFORE INSERT ON kips WHEN NEW.measureUnit='fail' BEGIN SELECT RAISE(ABORT,'import failure'); END");
    const file=await upload('Позиция;Тип;Описание;Единица\n0001;Датчик;rollback;бар\n0002;Датчик;new;fail'),preview=await service.preview(1,file.session.id,config);
    const result=await apply(file.session.id,preview.previewToken);expect(result.report.job.status).toBe('failed');expect(result.report.result).toMatchObject({rolledBack:true,appliedCounts:{created:0,updated:0}});expect(result.report.result!.rows.every((row:{applied:boolean})=>!row.applied)).toBe(true);
    expect(await select('SELECT description FROM device_references WHERE id=101')).toEqual([{description:'Кириллица'}]);expect(await select('SELECT measureUnit FROM kips WHERE deviceReferenceId=101')).toEqual([{measureUnit:'мА'}]);expect(await select("SELECT * FROM device_references WHERE posDesignation='0002'")).toEqual([]);
    await database.query('DROP TRIGGER fail_import');const fresh=await service.preview(1,file.session.id,config);await apply(file.session.id,fresh.previewToken);
    expect((await service.report(1,file.session.id,true,result.jobId)).result).toEqual(result.report.result);
  });
  it('rolls back device writes if acknowledging the job/report fails after all rows',async()=>{
    await database.query("CREATE TRIGGER fail_ack BEFORE UPDATE ON background_jobs WHEN NEW.kind='device_import' AND NEW.state='completed' BEGIN SELECT RAISE(ABORT,'ack failure'); END");
    const file=await upload(),preview=await service.preview(1,file.session.id,config),result=await apply(file.session.id,preview.previewToken);expect(result.report.job.status).toBe('failed');
    expect(await select('SELECT description FROM device_references WHERE id=101')).toEqual([{description:'Кириллица'}]);expect(await select("SELECT * FROM device_references WHERE posDesignation='0002'")).toEqual([]);
    expect(await select('SELECT * FROM device_audit_events')).toEqual([]);
  });
  it('recovers an interrupted job from persisted source/preview and resumes without duplicate application',async()=>{
    const file=await upload(),preview=await service.preview(1,file.session.id,config),job=await service.apply(1,file.session.id,{previewToken:preview.previewToken,excludeErrorRows:false,requestKey:randomUUID()});
    await database.query("UPDATE background_jobs SET state='running',stage='applying',attempts=1 WHERE id=:id",{replacements:{id:job.jobId}});await database.close();
    database=new Sequelize({dialect:'sqlite',storage:path.join(directory,'test.sqlite'),logging:false});service=new DeviceImports(database);await service.queue.recover();await service.queue.processNext();
    const report=await service.report(1,file.session.id);expect(report.job).toMatchObject({status:'completed',attempts:2,completed:2,total:2});expect(await select("SELECT COUNT(*) AS n FROM device_references WHERE posDesignation='0002'")).toEqual([{n:1}]);
  });
  it('isolates same designations by project and blocks archive writes including already queued jobs',async()=>{
    const file=await upload(undefined,2),preview=await service.preview(2,file.session.id,config);expect(preview.counts.create).toBe(2);
    await expect(service.analyze(1,file.session.id,importParseSchema.parse({}))).rejects.toMatchObject({code:'IMPORT_NOT_FOUND'});
    await service.apply(2,file.session.id,{previewToken:preview.previewToken,excludeErrorRows:false,requestKey:randomUUID()});await database.query("UPDATE projects SET status='archived' WHERE id=2");await service.queue.processNext();
    expect((await service.report(2,file.session.id)).job.status).toBe('failed');await expect(upload(undefined,2)).rejects.toMatchObject({code:'PROJECT_ARCHIVED'});
    expect(await select('SELECT COUNT(*) AS n FROM device_references WHERE project_id=2')).toEqual([{n:0}]);
  });
  it('validates counts, mappings and category changes without deleting parameters or assignments',async()=>{
    const file=await upload('Позиция;Тип;Описание;Количество\n0001;Датчик;X;-1\n0002;Датчик;Y;3.5');
    const mapped={...config,mapping:{'device.posDesignation':0,'device.deviceType':1,'kip.controlPoints':3}};
    expect((await service.preview(1,file.session.id,mapped)).counts.error).toBe(2);
    await expect(service.preview(1,file.session.id,{...config,mapping:{'device.posDesignation':199}})).rejects.toMatchObject({code:'IMPORT_MAPPING_INVALID'});
    await expect(service.preview(1,file.session.id,{...config,category:'zra'})).rejects.toMatchObject({code:'IMPORT_MAPPING_CATEGORY'});
    const category=await service.preview(1,file.session.id,{...config,category:'zra',mapping:{'device.posDesignation':0,'device.deviceType':1}});expect(category.items[0].errors[0].field).toBe('device.dataCategory');expect(await select('SELECT * FROM kips')).toHaveLength(1);
  });
  it('validates underlying XLSX counts without rounding them through the displayed number format',async()=>{
    const workbook=new ExcelJS.Workbook(),sheet=workbook.addWorksheet('КИП');sheet.addRow(['Позиция','Тип','Количество']);sheet.addRow(['0002','Датчик',1.5]);sheet.getCell('C2').numFmt='0';sheet.addRow(['0003','Датчик',0]);
    const file=await service.upload(1,'counts.xlsx',Buffer.from(await workbook.xlsx.writeBuffer()),1,importParseSchema.parse({}));expect(file.table.rows[0].values[2]).toBe('2');
    const preview=await service.preview(1,file.session.id,{...config,mapping:{'device.posDesignation':0,'device.deviceType':1,'kip.controlPoints':2}});expect(preview.items[0].errors[0].field).toBe('kip.controlPoints');expect(preview.items[1].status).toBe('create');expect(preview.items[1].changes).toContainEqual({field:'kip.controlPoints',before:null,after:0});
  });
  it('supports ZRA parameters and safe promotion from unknown without legacy Device inserts',async()=>{
    await new ProjectDeviceWriter(database).create(1,{device:{posDesignation:'0002',deviceType:'Клапан',dataCategory:'unknown'}});
    const file=await upload('Позиция;Тип;Среда;Фитинги\n0002;Клапан;Вода;0\n0003;Клапан;Воздух;2');
    const preview=await service.preview(1,file.session.id,{...config,category:'zra',mapping:{'device.posDesignation':0,'device.deviceType':1,'zra.medium':2,'zra.fittingsCount':3}});
    await apply(file.session.id,preview.previewToken);expect(await select('SELECT medium,fittingsCount FROM zras ORDER BY deviceReferenceId')).toEqual([{medium:'Вода',fittingsCount:0},{medium:'Воздух',fittingsCount:2}]);expect(await select('SELECT COUNT(*) AS n FROM devices')).toEqual([{n:1}]);
  });
  it('exposes project-scoped API for ordinary users, paged preview and an authorized downloadable report',async()=>{
    // Use the registered factory service behind the router for deterministic queue processing.
    const app=express();app.use(express.json());app.use(attachRequestContext);app.use('/api/v2/projects',createProjectV2Router(database,directory));app.use(errorHandler);
    const api=(suffix:string)=>`/api/v2/projects/1/imports${suffix}`,auth={'Authorization':'Bearer user'};
    await request(app).post(api('')).attach('file',Buffer.from('A;B\n1;X'),'a.csv').expect(401);
    const uploaded=await request(app).post(api('')).set(auth).attach('file',Buffer.from('Позиция;Тип;Описание;Единица\n0001;Датчик;API;бар\n0002;Датчик;API;бар'),'0001.csv').expect(201),id=uploaded.body.session.id;
    const preview=await request(app).post(api(`/${id}/preview?limit=1&offset=1`)).set(auth).send(config).expect(200);expect(preview.body.items).toHaveLength(1);expect(preview.body.total).toBe(2);
    await request(app).get(`/api/v2/projects/2/imports/${id}/preview`).set(auth).expect(404);
    await request(app).post(api(`/${id}/apply`)).set(auth).send({previewToken:preview.body.previewToken,requestKey:randomUUID()}).expect(202);
    await service.queue.processNext();const downloaded=await request(app).get(api(`/${id}/report/download`)).set(auth).expect(200);expect(downloaded.body.result.rows).toHaveLength(2);expect(downloaded.headers['content-disposition']).toContain('attachment');
    await request(app).post(api('')).set(auth).expect(400);await request(app).post(api('')).set(auth).attach('file',Buffer.from('x'),'x.txt').expect(400);
  });
  it('keeps retired legacy writers disabled on canonical databases even if migration history is damaged',async()=>{
    let writes=0;const app=express();app.use(attachRequestContext);app.use('/legacy',createImportCompatibility(database));app.post('/legacy',(_req,res)=>{writes++;res.json({success:true});});app.use(errorHandler);
    await request(app).post('/legacy').expect(410);await database.query('DROP TABLE schema_migrations');await request(app).post('/legacy').expect(503);expect(writes).toBe(0);
  });
  it('retains legacy handlers on an unmigrated copy and requires 011 for new uploads',async()=>{
    const legacy=await legacyFixture();try{const app=express();app.use(createImportCompatibility(legacy));app.post('/',(_req,res)=>{res.json({legacy:true});});app.use(errorHandler);await request(app).post('/').expect(200,{legacy:true});
      await runVersionedMigrations(legacy);await legacy.query('DELETE FROM schema_migrations WHERE version=11');const imports=new DeviceImports(legacy);await expect(imports.upload(1,'a.csv',Buffer.from('A;B\n1;X'),1,importParseSchema.parse({}))).rejects.toMatchObject({code:'MIGRATION_REQUIRED'});
    }finally{await legacy.close();}
  });
  it('adapts legacy filenames and named column maps to preview and separate explicit application',async()=>{
    const app=express();app.use(express.json());app.use(attachRequestContext);app.use((req,_res,next)=>{req.user={id:1,role:'user',username:'engineer',email:'engineer@test'};next();});app.use('/api/import',createImportCompatibility(database));app.use(errorHandler);
    await request(app).post('/api/import/analyze').attach('file',Buffer.from('A;B\n1;X'),'a.csv').expect(400);
    const file=(await request(app).post('/api/import/analyze?projectId=1').attach('file',Buffer.from('Позиция;Тип;Описание;Единица\n0001;Датчик;Legacy;бар\n0002;Датчик;Новый;мА'),'0001.csv').expect(200)).body;
    expect(file.tempFileName).toBe(file.session.id);expect(file.sampleData[0]['Позиция']).toBe('0001');
    const preview=(await request(app).post('/api/import/kip?projectId=1').send({tempFileName:file.tempFileName,columnMap:{posDesignation:'Позиция',deviceType:'Тип',description:'Описание',measureUnit:'Единица'}}).expect(200)).body;expect(preview).toMatchObject({success:false,state:'preview',counts:{create:1,update:1}});
    expect(await select('SELECT description FROM device_references WHERE id=101')).toEqual([{description:'Кириллица'}]);
    const body={tempFileName:file.tempFileName,previewToken:preview.previewToken,requestKey:randomUUID()},job=(await request(app).post('/api/import/kip?projectId=1').send(body).expect(202)).body;
    expect((await request(app).post('/api/import/kip?projectId=1').send(body).expect(202)).body.jobId).toBe(job.jobId);await service.queue.processNext();expect((await service.report(1,file.session.id)).result?.appliedCounts).toEqual({created:1,updated:1});
    await request(app).post('/api/import/zra?projectId=1').send(body).expect(409);await request(app).post('/api/import/kip?projectId=2').send(body).expect(404);await request(app).post('/api/import/temp?projectId=1').send({fileName:'../../file.csv',type:'kip'}).expect(400);
    await request(app).post('/api/import/kip?projectId=1').send({projectId:2,tempFileName:file.session.id,columnMap:{}}).expect(400);
    expect((await request(app).get('/api/import/stats?projectId=1').expect(200)).body.stats).toMatchObject({kip:2});expect((await request(app).get('/api/import/stats?projectId=2').expect(200)).body.stats).toEqual({});
  });
  it('rejects ambiguous legacy headers rather than guessing a duplicate column',async()=>{
    const app=express();app.use(express.json());app.use(attachRequestContext);
    app.use((req,_res,next)=>{req.user={id:1,role:'user',username:'engineer',email:'engineer@test'};next();});
    app.use('/api/import',createImportCompatibility(database));app.use(errorHandler);
    const file=await upload('Позиция;Тип;Тип;Единица\n0002;Датчик;Другой;бар');await request(app).post('/api/import/kip?projectId=1').send({tempFileName:file.session.id,columnMap:{posDesignation:'Позиция',deviceType:'Тип'}}).expect(400);
    await request(app).post('/api/import/kip?projectId=1').send({tempFileName:file.session.id,columnMap:{posDesignation:0,deviceType:1}}).expect(200);
  });
  it('returns persistent configuration and pages completed reports without truncating their downloads',async()=>{
    const file=await upload('Позиция;Тип\n'+Array.from({length:30},(_,i)=>`${String(i+10).padStart(5,'0')};Датчик`).join('\n')),mapped={...config,mapping:{'device.posDesignation':0,'device.deviceType':1}},preview=await service.preview(1,file.session.id,mapped);const job=await apply(file.session.id,preview.previewToken);
    expect(await service.info(1,file.session.id)).toMatchObject({config:mapped,previewToken:preview.previewToken,session:{jobId:job.jobId}});
    const page=await service.report(1,file.session.id,false,undefined,5,25);expect(page.result).toMatchObject({totalRows:30,limit:5,offset:25,appliedCounts:{created:30,updated:0}});expect(page.result?.rows).toHaveLength(5);expect((await service.report(1,file.session.id,true,job.jobId)).result?.rows).toHaveLength(30);
  });
});
