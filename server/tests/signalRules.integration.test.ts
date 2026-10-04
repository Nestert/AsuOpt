import fs from 'fs';
import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';
import express from 'express';
import request from 'supertest';
import { QueryTypes, Sequelize } from 'sequelize';
import { engineeringFixture } from './fixtures/engineering';
import { SignalRules } from '../src/services/SignalRules';
import { ProjectDeviceWriter } from '../src/services/ProjectDeviceWriter';
import { ProjectDeviceReader } from '../src/services/ProjectDeviceReader';
import { DeviceAudit } from '../src/services/DeviceAudit';
import { CanonicalSignalCatalog } from '../src/services/CanonicalSignalCatalog';
import { DatabaseMaintenance } from '../src/services/DatabaseMaintenance';
import { ProjectCopyService } from '../src/services/ProjectCopyService';
import { signalRuleSchema, type SignalRule } from '../src/contracts/signalRules';
import { createSignalRuleRouter } from '../src/routes/signalRuleRoutes';
import { errorHandler } from '../src/middleware/errorHandler';

describe('project signal policies and reviewed canonical application',()=>{
  let directory:string,database:Sequelize,rules:SignalRules,writer:ProjectDeviceWriter,reader:ProjectDeviceReader,app:express.Application;
  const actor={actorId:1,requestId:'authenticated-request'};
  const rule=(patch:Partial<SignalRule>={}):SignalRule=>signalRuleSchema.parse({id:'pressure',name:'Датчик давления',enabled:true,categories:['kip'],signals:[{signalId:11,count:4}],...patch});
  const rows=(sql:string)=>database.query(sql,{type:QueryTypes.SELECT});
  const apply=async(deviceIds=[101])=>{
    const preview=await rules.preview(1,{deviceIds}),body={deviceIds,previewToken:preview.previewToken,requestKey:randomUUID()};
    return {preview,body,result:await rules.apply(1,body,actor)};
  };
  beforeEach(async()=>{
    directory=fs.mkdtempSync(path.join(os.tmpdir(),'asuopt-rules-'));database=await engineeringFixture(path.join(directory,'fixture.sqlite'));
    await database.query("UPDATE device_signals SET source='automatic' WHERE deviceReferenceId=101");
    rules=new SignalRules(database);writer=new ProjectDeviceWriter(database);reader=new ProjectDeviceReader(database);
    app=express();app.use(express.json());app.use((req,_res,next)=>{req.user={id:1,username:'engineer',email:'engineer@example.test',role:'user'};next();});app.use('/projects',createSignalRuleRouter(database));app.use(errorHandler);
  });
  afterEach(async()=>{await database.close();fs.rmSync(directory,{recursive:true});});
  it('saves without assigning; coalesces identical demands and records verified actor once for a repeated apply',async()=>{
    const saved=await rules.savePolicy(1,{rules:[rule(),rule({id:'second',name:'Второе совпадение'})],expectedUpdatedAt:null},1);
    expect((await reader.detail(1,101)).device.signalCounts.AI).toBe(3);
    const {preview,body,result}=await apply();
    expect(preview.items[0].matchedRules).toHaveLength(2);expect(preview.items[0].signals[0]).toMatchObject({after:4,disposition:'update'});expect(preview.conflicts).toBe(0);
    expect((await reader.detail(1,101)).device.signalCounts).toEqual({AI:4,AO:0,DI:2,DO:0});
    expect(await rules.apply(1,body,actor)).toEqual(result);
    expect(await rules.apply(1,{...body,requestKey:body.requestKey.toUpperCase()},actor)).toEqual(result);
    await expect(rules.apply(1,{...body,previewToken:'a'.repeat(64)},actor)).rejects.toMatchObject({code:'ENGINEERING_REQUEST_KEY_REUSED'});
    const journal=(await new DeviceAudit(database).list(1,101)).items;expect(journal).toHaveLength(1);expect(journal[0]).toMatchObject({actorId:1,action:'signalRules',operationId:result.operationId});
    await expect(rules.savePolicy(1,{rules:[],expectedUpdatedAt:null},1)).rejects.toMatchObject({code:'SIGNAL_RULE_POLICY_CHANGED'});
    expect((await rules.policy(1)).updatedAt).toBe(saved.updatedAt);
  });
  it('rejects conflicting quantities for the whole selection and shows the matching rules',async()=>{
    await rules.savePolicy(1,{rules:[rule(),rule({id:'incompatible',signals:[{signalId:11,count:2}]})],expectedUpdatedAt:null},1);
    const preview=await rules.preview(1,{deviceIds:[101]});expect(preview.conflicts).toBe(1);expect(preview.items[0].signals[0]).toMatchObject({disposition:'conflict',ruleIds:['pressure','incompatible']});
    await expect(rules.apply(1,{deviceIds:[101],previewToken:preview.previewToken,requestKey:randomUUID()},actor)).rejects.toMatchObject({code:'SIGNAL_RULE_CONFLICT'});
    expect((await reader.detail(1,101)).device.signalCounts.AI).toBe(3);expect(await rows('SELECT * FROM engineering_operation_results')).toEqual([]);
  });
  it('matches typed conditions with the common selector and does not cross projects or execute SQL text',async()=>{
    const foreign=await writer.create(2,{device:{posDesignation:'0001',deviceType:'Датчик',dataCategory:'kip'},kip:{article:'00123'}},actor);
    const empty=await writer.create(1,{device:{posDesignation:'0002',deviceType:'Клапан',dataCategory:'zra'},zra:{medium:'Вода'}},actor);
    await rules.savePolicy(1,{rules:[rule({deviceTypes:['Датчик'],conditions:[{field:'device.description',operator:'contains',value:'Кириллица'},{field:'kip.article',operator:'empty'}]})],expectedUpdatedAt:null},1);
    const preview=await rules.preview(1,{deviceIds:[101,empty.device.id]});expect(preview.items[0].matchedRules).toHaveLength(1);expect(preview.items[1].matchedRules).toEqual([]);
    await expect(rules.preview(1,{deviceIds:[foreign.device.id]})).rejects.toMatchObject({code:'DEVICE_NOT_FOUND'});
    const policy=await rules.policy(1);await rules.savePolicy(1,{rules:[rule({conditions:[{field:'device.description',operator:'contains',value:"%' OR 1=1 --"}]})],expectedUpdatedAt:policy.updatedAt},1);
    expect((await rules.preview(1,{deviceIds:[101]})).items[0].matchedRules).toEqual([]);
  });
  it('preserves manual assignments, manual exclusions and unrelated automatic signals',async()=>{
    await writer.assignSignal(1,101,11,8,actor);await writer.unassignSignal(1,101,12,actor);
    await rules.savePolicy(1,{rules:[rule({signals:[{signalId:11,count:4},{signalId:12,count:5}]})],expectedUpdatedAt:null},1);
    const {preview}=await apply();expect(preview.items[0].signals.map(signal=>signal.disposition)).toEqual(['manual','excluded']);
    expect((await reader.detail(1,101)).device.signalCounts).toEqual({AI:8,AO:0,DI:0,DO:0});
    expect(await rows('SELECT * FROM device_signal_overrides WHERE deviceReferenceId=101')).toHaveLength(1);
    expect(await rows('SELECT applied_json FROM project_signal_rule_bindings')).toEqual([{applied_json:'[]'}]);
  });
  it('removes only unchanged profile-owned signals and protects edited automatic counts across repeated applications',async()=>{
    await rules.savePolicy(1,{rules:[rule({signals:[{signalId:11,count:4},{signalId:12,count:2}]})],expectedUpdatedAt:null},1);await apply();
    // Existing identical DI was not created by this profile and must not be claimed.
    let policy=await rules.policy(1);await rules.savePolicy(1,{rules:[],expectedUpdatedAt:policy.updatedAt},1);
    const removal=await apply();expect(removal.preview.items[0].signals).toHaveLength(1);expect(removal.preview.items[0].signals[0].disposition).toBe('remove');
    expect((await reader.detail(1,101)).device.signalCounts).toEqual({AI:0,AO:0,DI:2,DO:0});
    policy=await rules.policy(1);await rules.savePolicy(1,{rules:[rule()],expectedUpdatedAt:policy.updatedAt},1);await apply();
    await database.query('UPDATE device_signals SET count=9 WHERE deviceReferenceId=101 AND signalId=11');
    for(let index=0;index<2;index++){const reviewed=await apply();expect(reviewed.preview.items[0].signals[0].disposition).toBe('protected');expect((await reader.detail(1,101)).device.signalCounts.AI).toBe(9);}
    policy=await rules.policy(1);await rules.savePolicy(1,{rules:[],expectedUpdatedAt:policy.updatedAt},1);expect((await apply()).preview.items[0].signals[0].disposition).toBe('protected');
    expect((await reader.detail(1,101)).device.signalCounts).toEqual({AI:9,AO:0,DI:2,DO:0});
    expect((await apply()).preview.items[0].signals[0].disposition).toBe('protected');
    policy=await rules.policy(1);await rules.savePolicy(1,{rules:[rule()],expectedUpdatedAt:policy.updatedAt},1);
    expect((await apply()).preview.items[0].signals[0].disposition).toBe('protected');
    expect((await reader.detail(1,101)).device.signalCounts.AI).toBe(9);
  });
  it('rejects stale device, policy and catalog previews without recording a result',async()=>{
    await rules.savePolicy(1,{rules:[rule()],expectedUpdatedAt:null},1);
    let preview=await rules.preview(1,{deviceIds:[101]});await writer.assignSignal(1,101,12,7,actor);
    const submit=()=>rules.apply(1,{deviceIds:[101],previewToken:preview.previewToken,requestKey:randomUUID()},actor);
    await expect(submit()).rejects.toMatchObject({code:'SIGNAL_RULE_PREVIEW_STALE'});
    preview=await rules.preview(1,{deviceIds:[101]});const policy=await rules.policy(1);await rules.savePolicy(1,{rules:[rule({name:'Другое имя'})],expectedUpdatedAt:policy.updatedAt},1);
    await expect(submit()).rejects.toMatchObject({code:'SIGNAL_RULE_PREVIEW_STALE'});
    preview=await rules.preview(1,{deviceIds:[101]});await database.query("UPDATE signals SET name='Переименовано' WHERE id=11");
    await expect(submit()).rejects.toMatchObject({code:'SIGNAL_RULE_PREVIEW_STALE'});expect(await rows('SELECT * FROM engineering_operation_results')).toEqual([]);
  });
  it('rolls back an earlier device, totals, audit, ownership and receipt if a later selected device fails',async()=>{
    const second=await writer.create(1,{device:{posDesignation:'0002',deviceType:'Датчик',dataCategory:'kip'}},actor);
    await rules.savePolicy(1,{rules:[rule()],expectedUpdatedAt:null},1);
    await database.query('CREATE TRIGGER fail_rule_insert BEFORE INSERT ON device_signals WHEN NEW.deviceReferenceId='+second.device.id+" BEGIN SELECT RAISE(ABORT,'synthetic failure'); END");
    const before=await rows('SELECT * FROM signals ORDER BY id'),journal=await rows('SELECT * FROM device_audit_events ORDER BY id'),deviceIds=[101,second.device.id],preview=await rules.preview(1,{deviceIds});
    await expect(rules.apply(1,{deviceIds,previewToken:preview.previewToken,requestKey:randomUUID()},actor)).rejects.toThrow();
    expect((await reader.detail(1,101)).device.signalCounts.AI).toBe(3);expect(await rows('SELECT * FROM signals ORDER BY id')).toEqual(before);expect(await rows('SELECT * FROM device_audit_events ORDER BY id')).toEqual(journal);
    expect(await rows('SELECT * FROM project_signal_rule_bindings')).toEqual([]);expect(await rows('SELECT * FROM engineering_operation_results')).toEqual([]);
  });
  it('protects catalog dependencies and archive writes; completed retries remain safe',async()=>{
    await database.query("INSERT INTO signals(id,type,name,totalCount) VALUES(15,'DO','Не назначено',0)");
    await rules.savePolicy(1,{rules:[rule({signals:[{signalId:15,count:1}]})],expectedUpdatedAt:null},1);
    await expect(new CanonicalSignalCatalog(database).remove(15)).rejects.toMatchObject({code:'SIGNAL_IN_RULE'});
    expect((await new DatabaseMaintenance(database,path.join(directory,'uploads')).preview({action:'unused_signals'})).counts.signals).toBe(0);
    const {body,result}=await apply();await database.query("UPDATE projects SET status='archived' WHERE id=1");
    expect(await rules.apply(1,body,actor)).toEqual(result);
    const preview=await rules.preview(1,{deviceIds:[101]});await expect(rules.apply(1,{deviceIds:[101],previewToken:preview.previewToken,requestKey:randomUUID()},actor)).rejects.toMatchObject({code:'PROJECT_ARCHIVED'});
    await expect(rules.savePolicy(1,{rules:[],expectedUpdatedAt:(await rules.policy(1)).updatedAt},1)).rejects.toMatchObject({code:'PROJECT_ARCHIVED'});
  });
  it('copies policy and ownership with new device IDs and preserves the original when removing the copied project',async()=>{
    const root=path.join(directory,'uploads');fs.mkdirSync(path.join(root,'documents/5'),{recursive:true});fs.writeFileSync(path.join(root,'documents/5/v1.pdf'),'old');fs.writeFileSync(path.join(root,'documents/5/v2.pdf'),'latest');
    await rules.savePolicy(1,{rules:[rule()],expectedUpdatedAt:null},1);await apply();
    const copy=await new ProjectCopyService(database,root).copy(1,{name:'Копия',code:'COPY'},1),devices=await reader.list(copy.projectId,{limit:100,offset:0,sort:'posDesignation',order:'ASC'}),copied=devices.items.find(device=>device.posDesignation==='0001')!;
    expect(copied.id).not.toBe(101);expect((await rules.policy(copy.projectId)).rules).toEqual([rule()]);
    const policy=await rules.policy(copy.projectId);await rules.savePolicy(copy.projectId,{rules:[],expectedUpdatedAt:policy.updatedAt},1);
    const preview=await rules.preview(copy.projectId,{deviceIds:[copied.id]});expect(preview.items[0].signals[0].disposition).toBe('remove');
    await rules.apply(copy.projectId,{deviceIds:[copied.id],previewToken:preview.previewToken,requestKey:randomUUID()},actor);
    expect((await reader.detail(1,101)).device.signalCounts.AI).toBe(4);expect((await reader.detail(copy.projectId,copied.id)).device.signalCounts.AI).toBe(0);
    const maintenance=new DatabaseMaintenance(database,root),scope={action:'project_delete' as const,projectId:copy.projectId},review=await maintenance.preview(scope);
    await maintenance.apply({scope,previewToken:review.previewToken,confirmation:review.confirmation,requestKey:randomUUID()},1);expect((await rules.policy(1)).rules).toEqual([rule()]);expect(await rows('PRAGMA foreign_key_check')).toEqual([]);
  });
  it('validates API bodies and uses authenticated identity, with bounded project-scoped selection',async()=>{
    await request(app).put('/projects/1/signal-rules').send({rules:[rule()],expectedUpdatedAt:null,actorId:99}).expect(400);
    await request(app).put('/projects/1/signal-rules').send({rules:[rule({signals:[{signalId:999,count:1}]})],expectedUpdatedAt:null}).expect(404);
    await request(app).put('/projects/1/signal-rules').send({rules:[rule()],expectedUpdatedAt:null}).expect(200);
    const preview=(await request(app).post('/projects/1/signal-rules/preview').send({deviceIds:[101]}).expect(200)).body;
    await request(app).post('/projects/2/signal-rules/preview').send({deviceIds:[101]}).expect(404);
    await request(app).post('/projects/1/signal-rules/apply').send({deviceIds:[101],previewToken:preview.previewToken,requestKey:randomUUID()}).expect(200);
    expect((await new DeviceAudit(database).list(1,101)).items[0].actorId).toBe(1);
    await request(app).post('/projects/1/signal-rules/preview').send({deviceIds:[101,101]}).expect(400);
  });
});
