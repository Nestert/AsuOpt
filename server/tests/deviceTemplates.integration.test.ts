import fs from 'fs';
import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';
import express from 'express';
import request from 'supertest';
import { QueryTypes, Sequelize } from 'sequelize';
import { engineeringFixture } from './fixtures/engineering';
import { DeviceTemplates } from '../src/services/DeviceTemplates';
import { ProjectDeviceWriter } from '../src/services/ProjectDeviceWriter';
import { ProjectDeviceReader } from '../src/services/ProjectDeviceReader';
import { DeviceDocuments } from '../src/services/DeviceDocuments';
import { DeviceAudit } from '../src/services/DeviceAudit';
import { ProjectCopyService } from '../src/services/ProjectCopyService';
import { DocumentStorage } from '../src/services/DocumentStorage';
import { CanonicalSignalCatalog } from '../src/services/CanonicalSignalCatalog';
import { DatabaseMaintenance } from '../src/services/DatabaseMaintenance';
import { createDeviceTemplateRouter } from '../src/routes/deviceTemplateRoutes';
import { createTemplateSchema, publishTemplateVersionSchema, templateUpdatePreviewSchema, type TemplateContent } from '../src/contracts/deviceTemplates';
import { errorHandler } from '../src/middleware/errorHandler';

describe('versioned device templates and canonical repeat-safe application',()=>{
  let directory:string,root:string,database:Sequelize,templates:DeviceTemplates,writer:ProjectDeviceWriter,reader:ProjectDeviceReader,app:express.Application;
  const actor={actorId:1,requestId:'verified-request'};
  const content:TemplateContent={device:{deviceType:'Датчик',dataCategory:'kip',systemCode:null},kip:{article:'00123',manufacturer:'Завод'},signals:[{signalId:11,count:3},{signalId:12,count:2}],documents:[{documentId:5,versionId:7,role:'passport',page:1}]};
  beforeEach(async()=>{
    directory=fs.mkdtempSync(path.join(os.tmpdir(),'asuopt-templates-'));root=path.join(directory,'uploads');
    database=await engineeringFixture(path.join(directory,'fixture.sqlite'));templates=new DeviceTemplates(database);writer=new ProjectDeviceWriter(database);reader=new ProjectDeviceReader(database);
    fs.mkdirSync(path.join(root,'documents/5'),{recursive:true});fs.writeFileSync(path.join(root,'documents/5/v1.pdf'),'%PDF-1.4\nold');fs.writeFileSync(path.join(root,'documents/5/v2.pdf'),'%PDF-1.4\nlatest');
    app=express();app.use(express.json());app.use((req,_res,next)=>{req.user={id:1,username:'engineer',email:'engineer@example.test',role:'user'};next();});app.use('/projects',createDeviceTemplateRouter(database));app.use(errorHandler);
  });
  afterEach(async()=>{await database.close();fs.rmSync(directory,{recursive:true});});
  const create=()=>templates.create(1,createTemplateSchema.parse({name:'Давление',content}),1);
  const instantiate=async(versionId:number,designations=['0100','0101'])=>{
    const input={versionId,designations},preview=await templates.previewCreate(1,input),body={...input,previewToken:preview.previewToken,requestKey:randomUUID()};
    return {result:await templates.applyCreate(1,body,actor),body};
  };
  const rows=(sql:string)=>database.query(sql,{type:QueryTypes.SELECT});
  it('creates the reviewed series atomically with quantities, pinned documents and canonical IDs; repeat returns the same result',async()=>{
    const created=await create(),{result,body}=await instantiate(created.version.id);
    expect(result).toMatchObject({created:2,updated:0});
    expect(await templates.applyCreate(1,body,actor)).toEqual(result);
    expect(await templates.applyCreate(1,{...body,requestKey:body.requestKey.toUpperCase()},actor)).toEqual(result);
    await expect(templates.applyCreate(1,{...body,designations:['0102']},actor)).rejects.toMatchObject({code:'ENGINEERING_REQUEST_KEY_REUSED'});
    for(const id of result.deviceIds) {
      expect(await reader.detail(1,id)).toMatchObject({device:{dataCategory:'kip',systemCode:null,signalCounts:{AI:3,DI:2}},kip:{article:'00123'}});
      expect((await new DeviceDocuments(database).list(1,id)).items[0]).toMatchObject({versionId:7,resolvedVersionId:7});
      expect((await new DeviceAudit(database).list(1,id)).items).toHaveLength(1);
      expect((await new DeviceAudit(database).list(1,id)).items[0]).toMatchObject({action:'templateCreate',actorId:1,operationId:result.operationId,source:'template',after:{signals:[{signalId:11,count:3,source:'automatic'},{signalId:12,count:2,source:'automatic'}]}});
    }
    expect(await rows('PRAGMA foreign_key_check')).toEqual([]);
  });
  it('keeps versions immutable, detects competing publication and never updates existing devices by publishing',async()=>{
    const created=await create(),{result}=await instantiate(created.version.id);
    const next=await templates.publish(1,created.template.id,publishTemplateVersionSchema.parse({name:'Новая версия',content:{...content,kip:{article:'00999'}},expectedLatestVersionId:created.version.id}),1);
    expect((await templates.getVersion(1,created.version.id)).content.kip?.article).toBe('00123');
    expect(await reader.detail(1,result.deviceIds[0])).toMatchObject({kip:{article:'00123'}});
    await expect(database.query("UPDATE device_template_versions SET content_json='{}' WHERE id="+created.version.id)).rejects.toThrow();
    await expect(templates.publish(1,created.template.id,publishTemplateVersionSchema.parse({name:'Конкурирующая',content,expectedLatestVersionId:created.version.id}),1)).rejects.toMatchObject({code:'DEVICE_TEMPLATE_CHANGED'});
    expect((await templates.versions(1,created.template.id,1,1)).items[0].id).toBe(created.version.id);expect(next.version.number).toBe(2);
  });
  it('rejects occupied designations, foreign references and stale create previews without partial rows',async()=>{
    const created=await create(),before=await rows('SELECT id FROM device_references ORDER BY id'),preview=await templates.previewCreate(1,{versionId:created.version.id,designations:['0001','0101']});
    expect(preview.items[0].conflict).toBe(true);
    await expect(templates.applyCreate(1,{versionId:created.version.id,designations:['0001','0101'],previewToken:preview.previewToken,requestKey:randomUUID()},actor)).rejects.toMatchObject({code:'DEVICE_DUPLICATE'});
    await expect(templates.previewCreate(2,{versionId:created.version.id,designations:['0101']})).rejects.toMatchObject({code:'DEVICE_TEMPLATE_VERSION_NOT_FOUND'});
    for(const next of [{...content,documents:[{...content.documents[0],documentId:6}]},{...content,documents:[{...content.documents[0],documentId:6,versionId:7}]},{...content,signals:[{signalId:999,count:1}]}])await expect(templates.create(1,createTemplateSchema.parse({name:'Неверный',content:next}),1)).rejects.toBeDefined();
    const input={versionId:created.version.id,designations:['0101']},fresh=await templates.previewCreate(1,input);
    await templates.publish(1,created.template.id,publishTemplateVersionSchema.parse({name:'Переименовано',content,expectedLatestVersionId:created.version.id}),1);
    await expect(templates.applyCreate(1,{...input,previewToken:fresh.previewToken,requestKey:randomUUID()},actor)).rejects.toMatchObject({code:'TEMPLATE_PREVIEW_STALE'});
    expect(await rows('SELECT id FROM device_references ORDER BY id')).toEqual(before);
  });
  it('journals a reviewed version transition even if fields and quantities remain identical',async()=>{
    const created=await create(),{result}=await instantiate(created.version.id,['0100']),id=result.deviceIds[0];
    const next=await templates.publish(1,created.template.id,publishTemplateVersionSchema.parse({name:'Давление',content,expectedLatestVersionId:created.version.id}),1);
    const input=templateUpdatePreviewSchema.parse({versionId:next.version.id,deviceIds:[id]}),preview=await templates.previewUpdate(1,input),body={...input,previewToken:preview.previewToken,requestKey:randomUUID()};
    await templates.applyUpdate(1,body,actor);await templates.applyUpdate(1,body,actor);
    const events=(await new DeviceAudit(database).list(1,id)).items;
    expect(events).toHaveLength(2);expect(events[0]).toMatchObject({action:'templateUpdate',before:{template:{versionId:created.version.id,versionNumber:1}},after:{template:{versionId:next.version.id,versionNumber:2}}});
    expect((await templates.instances(1,created.template.id,1,0,'010')).items[0]).toMatchObject({deviceId:id,versionId:next.version.id,versionNumber:2});
  });
  it('rolls back devices, parameters, signals, links, bindings, journal and receipt when the second position fails',async()=>{
    const created=await create(),input={versionId:created.version.id,designations:['0100','0101']},preview=await templates.previewCreate(1,input);
    await database.query("CREATE TRIGGER fail_template_link BEFORE INSERT ON device_document_links WHEN NEW.device_id=(SELECT id FROM device_references WHERE posDesignation='0101' AND project_id=1) BEGIN SELECT RAISE(ABORT,'synthetic failure'); END");
    await expect(templates.applyCreate(1,{...input,previewToken:preview.previewToken,requestKey:randomUUID()},actor)).rejects.toThrow();
    expect(await rows("SELECT id FROM device_references WHERE posDesignation IN('0100','0101')")).toEqual([]);
    for(const table of ['device_template_bindings','device_document_links','device_audit_events','engineering_operation_results'])expect(await rows('SELECT * FROM '+table)).toEqual([]);
    expect((await reader.detail(1,101)).device.signalCounts).toEqual({AI:3,AO:0,DI:2,DO:0});
  });
  it('updates unchanged template fields while preserving edited parameters, manual signals and exclusions',async()=>{
    const created=await create(),{result}=await instantiate(created.version.id,['0100']),id=result.deviceIds[0];
    await writer.assignSignal(1,id,11,5,actor);await writer.unassignSignal(1,id,12,actor);
    const current=await reader.detail(1,id);await writer.update(1,id,{expectedUpdatedAt:current.device.updatedAt,device:{},kip:{manufacturer:'Ручной выбор'},clearPreviousParameters:false},actor);
    await database.query("INSERT INTO signals(id,type,name,totalCount) VALUES(15,'DO','Команда',0)");
    const next=await templates.publish(1,created.template.id,publishTemplateVersionSchema.parse({name:'Версия 2',expectedLatestVersionId:created.version.id,content:{...content,kip:{manufacturer:'Новый завод',article:'00456'},signals:[{signalId:11,count:4},{signalId:12,count:1},{signalId:15,count:1}]}}),1);
    const input=templateUpdatePreviewSchema.parse({versionId:next.version.id,deviceIds:[id]}),preview=await templates.previewUpdate(1,input);
    expect(preview.items[0].fields.find(field=>field.field==='manufacturer')).toMatchObject({preserved:true});
    expect(preview.items[0].signals.filter(signal=>signal.preserved)).toHaveLength(2);
    const body={...input,previewToken:preview.previewToken,requestKey:randomUUID()},applied=await templates.applyUpdate(1,body,actor);
    expect(await templates.applyUpdate(1,body,actor)).toEqual(applied);
    expect(await reader.detail(1,id)).toMatchObject({kip:{article:'00456',manufacturer:'Ручной выбор'},device:{signalCounts:{AI:5,DI:0,DO:1}}});
    expect(await templates.binding(1,id)).toMatchObject({versionId:next.version.id,versionNumber:2});
    expect(await rows('SELECT * FROM device_signal_overrides WHERE deviceReferenceId='+id)).toHaveLength(1);
  });
  it('removes only unchanged automatic signals owned by the old template and retains other automatic quantities',async()=>{
    const created=await create(),{result}=await instantiate(created.version.id,['0100']),id=result.deviceIds[0];
    await database.query('UPDATE device_signals SET count=8 WHERE deviceReferenceId='+id+' AND signalId=11');
    const next=await templates.publish(1,created.template.id,publishTemplateVersionSchema.parse({name:'Без сигналов',content:{...content,signals:[]},expectedLatestVersionId:created.version.id}),1);
    const input=templateUpdatePreviewSchema.parse({versionId:next.version.id,deviceIds:[id]}),preview=await templates.previewUpdate(1,input);
    await templates.applyUpdate(1,{...input,previewToken:preview.previewToken,requestKey:randomUUID()},actor);
    expect((await reader.detail(1,id)).device.signalCounts).toEqual({AI:8,AO:0,DI:0,DO:0});
    expect(preview.items[0].signals.find(signal=>signal.signalId===11)?.preserved).toBe(true);
  });
  it('requires explicit category cleanup and rejects changes after an update preview atomically',async()=>{
    const created=await create(),{result}=await instantiate(created.version.id,['0100']),id=result.deviceIds[0];
    const next=await templates.publish(1,created.template.id,publishTemplateVersionSchema.parse({name:'Арматура',content:{device:{deviceType:'Клапан',dataCategory:'zra'},zra:{medium:'Вода'},signals:[],documents:[]},expectedLatestVersionId:created.version.id}),1);
    const input=templateUpdatePreviewSchema.parse({versionId:next.version.id,deviceIds:[id]}),preview=await templates.previewUpdate(1,input);
    expect(preview.items[0].categoryCleanupRequired).toBe(true);
    await expect(templates.applyUpdate(1,{...input,previewToken:preview.previewToken,requestKey:randomUUID()},actor)).rejects.toMatchObject({code:'CATEGORY_PARAMETERS_PRESENT'});
    const clear={...input,clearPreviousParameters:true},review=await templates.previewUpdate(1,clear);
    await writer.assignSignal(1,id,11,6,actor);
    await expect(templates.applyUpdate(1,{...clear,previewToken:review.previewToken,requestKey:randomUUID()},actor)).rejects.toMatchObject({code:'TEMPLATE_PREVIEW_STALE'});
    const refreshed=await templates.previewUpdate(1,clear);await templates.applyUpdate(1,{...clear,previewToken:refreshed.previewToken,requestKey:randomUUID()},actor);
    expect(await reader.detail(1,id)).toMatchObject({device:{dataCategory:'zra',signalCounts:{AI:6}},kip:null,zra:{medium:'Вода'}});
  });
  it('protects catalog/document dependencies and archive writes while completed repeats remain read-only',async()=>{
    const created=await create(),{result,body}=await instantiate(created.version.id);
    const catalog=new CanonicalSignalCatalog(database);await expect(catalog.remove(11)).rejects.toMatchObject({code:'SIGNAL_IN_USE'});
    await database.query("INSERT INTO signals(id,type,name,totalCount) VALUES(15,'DO','Только в шаблоне',0)");
    await templates.create(1,createTemplateSchema.parse({name:'Без экземпляров',content:{...content,signals:[{signalId:15,count:1}]}}),1);
    await expect(catalog.remove(15)).rejects.toMatchObject({code:'SIGNAL_IN_TEMPLATE'});
    const maintenance=new DatabaseMaintenance(database,root);
    expect((await maintenance.preview({action:'unused_signals'})).counts.signals).toBe(0);
    await expect(new DocumentStorage(database,root).remove(1,5,'original')).rejects.toMatchObject({code:'DOCUMENT_IN_TEMPLATE'});
    await templates.archive(1,created.template.id,{archived:true,expectedUpdatedAt:created.template.updatedAt});
    await expect(templates.previewCreate(1,{versionId:created.version.id,designations:['0200']})).rejects.toMatchObject({code:'DEVICE_TEMPLATE_ARCHIVED'});
    await database.query("UPDATE projects SET status='archived' WHERE id=1");
    expect(await templates.applyCreate(1,body,actor)).toEqual(result);
    await expect(create()).rejects.toMatchObject({code:'PROJECT_ARCHIVED'});
    expect((await templates.list(1)).total).toBe(2);
  });
  it('copies immutable versions, document references and bindings to independent project IDs and files',async()=>{
    const created=await create();await instantiate(created.version.id);
    const copy=await new ProjectCopyService(database,root).copy(1,{name:'Копия',code:'COPY'},1),copied=await templates.list(copy.projectId);
    expect(copied.total).toBe(1);expect(copied.items[0].id).not.toBe(created.template.id);
    const versions=await templates.versions(copy.projectId,copied.items[0].id),link=versions.items[0].content.documents[0];
    expect(link.documentId).not.toBe(5);expect(link.versionId).not.toBe(7);
    const devices=await reader.list(copy.projectId,{limit:100,offset:0,sort:'posDesignation',order:'ASC'}),device=devices.items.find(item=>item.posDesignation==='0100')!;
    expect(await templates.binding(copy.projectId,device.id)).toMatchObject({templateId:copied.items[0].id,versionId:versions.items[0].id});
    expect(await rows('PRAGMA foreign_key_check')).toEqual([]);
    const paths=await database.query<{storage_path:string}>('SELECT storage_path FROM document_versions WHERE id='+link.versionId,{type:QueryTypes.SELECT});expect(paths[0].storage_path).not.toBe('uploads/documents/5/v1.pdf');
    const maintenance=new DatabaseMaintenance(database,root),scope={action:'project_delete' as const,projectId:copy.projectId},preview=await maintenance.preview(scope);
    await maintenance.apply({scope,previewToken:preview.previewToken,confirmation:preview.confirmation,requestKey:randomUUID()},1);
    expect((await templates.list(1)).total).toBe(1);expect(await rows('PRAGMA foreign_key_check')).toEqual([]);
  });
  it('serves paginated authenticated-project routes and rejects invented actor/identity fields',async()=>{
    const created=await request(app).post('/projects/1/device-templates').send({name:'Шаблон API',content}).expect(201);
    await request(app).get('/projects/1/device-templates?limit=1&offset=0').expect(200).expect(response=>{expect(response.body).toMatchObject({total:1,limit:1,offset:0});});
    await request(app).get('/projects/2/device-templates/'+created.body.template.id).expect(404);
    await request(app).post('/projects/1/device-templates').send({name:'Bad',content,actorId:99}).expect(400);
    const input={versionId:created.body.version.id,designations:['0300']},preview=(await request(app).post('/projects/1/device-templates/create/preview').send(input).expect(200)).body;
    const result=(await request(app).post('/projects/1/device-templates/create/apply').send({...input,previewToken:preview.previewToken,requestKey:randomUUID()}).expect(201)).body;
    expect((await new DeviceAudit(database).list(1,result.deviceIds[0])).items[0].actorId).toBe(1);
  });
});
