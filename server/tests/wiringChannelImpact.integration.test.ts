import express from 'express';
import request from 'supertest';
import { createProjectV2Router } from '../src/routes/projectV2Routes';
import { attachRequestContext } from '../src/middleware/requestContext';
import { errorHandler } from '../src/middleware/errorHandler';
import { WiringChannelImpact } from '../src/services/WiringChannelImpact';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';
import { Sequelize, QueryTypes } from 'sequelize';
import { engineeringFixture } from './fixtures/engineering';
import { WiringWriter } from '../src/services/WiringWriter';
import { WiringGraph } from '../src/services/WiringGraph';
import { SignalInstances } from '../src/services/SignalInstances';
import { IoPlacementStructure } from '../src/services/IoPlacementStructure';
import { IoPlacementChannels } from '../src/services/IoPlacementChannels';
import { IoPlacementProposals } from '../src/services/IoPlacementProposals';
import { channelListSchema, type ModuleDefinition, type ChannelAssignmentApply } from '../src/contracts/ioPlacement';

jest.mock('../src/middleware/auth',()=>({authenticateToken:(req:express.Request,res:express.Response,next:express.NextFunction)=>{if(req.headers.authorization==='Bearer engineer'){req.user={id:1,role:'user',username:'engineer',email:'test@example.invalid'};next();}else res.status(401).end();}}));

describe('I/O preserves physical wiring with a current explicit impact confirmation',()=>{
  let database:Sequelize,directory:string,writer:WiringWriter,channels:IoPlacementChannels,proposals:IoPlacementProposals;
  beforeEach(async()=>{directory=fs.mkdtempSync(path.join(os.tmpdir(),'asuopt-wire-impact-'));database=await engineeringFixture(path.join(directory,'db.sqlite'));writer=new WiringWriter(database);channels=new IoPlacementChannels(database);proposals=new IoPlacementProposals(database);});
  afterEach(async()=>{await database.close();fs.rmSync(directory,{recursive:true,force:true});});
  async function setup(assigned=true){
    const signals=new SignalInstances(database),input={deviceId:101,signalId:11,count:1,nature:'physical' as const},preview=await signals.preview(1,input),detail=await signals.detail(1,{...input,previewToken:preview.previewToken,requestKey:randomUUID()},1);let signal=await signals.get(1,detail.instanceIds[0]);signal=await signals.update(1,signal.id,{expectedUpdatedAt:signal.updatedAt,changes:{electricalInterface:'4–20 мА'}},1);
    const structure=new IoPlacementStructure(database),cabinet=await structure.createCabinet(1,{name:'001',location:null,description:null},1),controller=await structure.createController(1,{cabinetId:cabinet.id,name:'001',model:null,description:null},1),station=await structure.createStation(1,{cabinetId:cabinet.id,controllerId:controller.id,name:'001',model:null,slots:[{label:'00',acceptedFamilies:['F']}]},1),slots=(await structure.slots(1,station.id)).items;
    const content:ModuleDefinition={name:'AI',family:'F',manufacturer:null,article:null,source:null,occupiedSlots:1,channels:['00','01'].map(label=>({label,modes:[{key:'AI',ioType:'AI',interfaces:{kind:'one_of',values:['4–20 мА']}}]}))},definition=await structure.createDefinition(1,content,1),install={definitionVersionId:definition.version.id,slotIds:[slots[0].id],name:'001'},plan=await structure.previewInstall(1,install),module=await structure.install(1,{...install,previewToken:plan.previewToken,requestKey:randomUUID()},1),targets=(await channels.list(1,channelListSchema.parse({moduleId:module.id}))).items;
    const assignInput={instanceId:signal.id,channelId:targets[0].id,modeKey:'AI',address:'00001',pinned:false},assignment=assigned?await channels.assign(1,{...assignInput,previewToken:(await channels.preview(1,assignInput)).previewToken,requestKey:randomUUID()},1):null;
    const from=await writer.createPoint(1,{requestKey:randomUUID(),content:{kind:'device',deviceId:101,label:'01',description:null}},1),to=await writer.createPoint(1,{requestKey:randomUUID(),content:{kind:'channel',channelId:targets[0].id,label:'01',description:null}},1),edge=await writer.createConnection(1,{requestKey:randomUUID(),content:{kind:'jumper',fromPointId:from.id,toPointId:to.id,label:null,article:null,sectionMm2:null,sharing:{kind:'shared',reason:'Общий участок'},description:null}},1),circuit=await writer.createCircuit(1,{requestKey:randomUUID(),content:{kind:'signal',label:'001',instanceIds:[signal.id],connectionIds:[edge.id],description:null}},1);
    return{signal,targets,assignment,edge,circuit,controller,from,to,move:{...assignInput,channelId:targets[1].id}};
  }
  async function snapshot(){const tables=['wire_cables','wire_cores','wire_strips','wire_points','wire_connections','wire_circuits','wire_circuit_connections','wire_circuit_instances','wire_audit_events'];return Promise.all(tables.map(table=>database.query(`SELECT * FROM ${table} ORDER BY rowid`,{type:QueryTypes.SELECT})));}
  test('a wired manual move without explicit preservation is rejected before any write',async()=>{const {move,signal}=await setup(),before=await snapshot(),preview=await channels.preview(1,move);await expect(channels.assign(1,{...move,previewToken:preview.previewToken,requestKey:randomUUID()},1)).rejects.toMatchObject({statusCode:409,code:'IO_WIRING_CONFIRMATION_REQUIRED'});expect(await snapshot()).toEqual(before);expect((await channels.forInstance(1,signal.id))?.channelId).not.toBe(move.channelId);});
  test('an edited physical connection invalidates an otherwise unchanged I/O preview',async()=>{const {move,edge}=await setup(),preview=await channels.preview(1,move);await writer.updateConnection(1,edge.id,{kind:'jumper',requestKey:randomUUID(),expectedUpdatedAt:edge.updatedAt,changes:{description:'Изменён участок'}},1);await expect(channels.assign(1,{...move,previewToken:preview.previewToken,requestKey:randomUUID()},1)).rejects.toMatchObject({code:'IO_PREVIEW_STALE'});});
  test('wired unassign without a fresh physical preview is rejected',async()=>{const {assignment}=await setup();await expect(channels.unassign(1,assignment!.id,{expectedUpdatedAt:assignment!.updatedAt,confirmation:'ОСВОБОДИТЬ КАНАЛ',requestKey:randomUUID()},1)).rejects.toMatchObject({code:'IO_WIRING_CONFIRMATION_REQUIRED'});});
  test('batch proposal cannot bypass explicit preservation of existing circuit endpoints',async()=>{const {signal,controller}=await setup(false),input={controllerId:controller.id,instanceIds:[signal.id],allowPartial:false},preview=await proposals.preview(1,input);expect(preview.allowed).toBe(true);const before=await snapshot();await expect(proposals.apply(1,{...input,previewToken:preview.previewToken,requestKey:randomUUID()},1)).rejects.toMatchObject({code:'IO_WIRING_CONFIRMATION_REQUIRED'});expect(await snapshot()).toEqual(before);expect(await channels.forInstance(1,signal.id)).toBeNull();});

  test('confirmed move preserves every physical row and replay works after graph changes and archive',async()=>{
    const {move,signal,edge,targets}=await setup(),before=await snapshot(),preview=await channels.preview(1,move);
    expect(preview.wiringImpact).toMatchObject({requiresConfirmation:true,counts:{circuits:1,connections:1,points:2}});
    const input:ChannelAssignmentApply={...move,previewToken:preview.previewToken,requestKey:randomUUID(),wiringConfirmation:'СОХРАНИТЬ ФИЗИЧЕСКУЮ ПРОВОДКУ'},result=await channels.assign(1,input,1);
    expect(result.channelId).toBe(targets[1].id);expect(await snapshot()).toEqual(before);
    expect((await new WiringGraph(database).instance(1,signal.id)).status).toBe('mismatch');
    await writer.updateConnection(1,edge.id,{kind:'jumper',requestKey:randomUUID(),expectedUpdatedAt:edge.updatedAt,changes:{description:'После операции'}},1);
    await database.query("UPDATE projects SET status='archived' WHERE id=1");const after=await snapshot();expect(await channels.assign(1,input,1)).toEqual(result);expect(await snapshot()).toEqual(after);
    await expect(channels.assign(1,{...input,requestKey:randomUUID()},1)).rejects.toMatchObject({code:'PROJECT_ARCHIVED'});
    await expect(channels.preview(2,move)).rejects.toMatchObject({code:'SIGNAL_INSTANCE_NOT_FOUND'});
    await expect(channels.assign(1,input,0)).rejects.toMatchObject({code:'ACTOR_REQUIRED'});
  });
  test('unassign requires current preview and preserves the complete graph and audit',async()=>{
    const {assignment,edge,signal}=await setup(),stamp={expectedUpdatedAt:assignment!.updatedAt},old=await channels.previewUnassign(1,assignment!.id,stamp);
    await writer.updateConnection(1,edge.id,{kind:'jumper',requestKey:randomUUID(),expectedUpdatedAt:edge.updatedAt,changes:{description:'Новый участок'}},1);
    const body={...stamp,confirmation:'ОСВОБОДИТЬ КАНАЛ' as const,requestKey:randomUUID(),previewToken:old.previewToken,wiringConfirmation:'СОХРАНИТЬ ФИЗИЧЕСКУЮ ПРОВОДКУ' as const};
    await expect(channels.unassign(1,assignment!.id,body,1)).rejects.toMatchObject({code:'IO_PREVIEW_STALE'});
    const preview=await channels.previewUnassign(1,assignment!.id,stamp),input={...body,previewToken:preview.previewToken},before=await snapshot(),result=await channels.unassign(1,assignment!.id,input,1);
    expect(await snapshot()).toEqual(before);expect(await channels.forInstance(1,signal.id)).toBeNull();expect((await new WiringGraph(database).instance(1,signal.id)).status).toBe('unassigned');
    expect(await channels.unassign(1,assignment!.id,input,1)).toEqual(result);expect(await snapshot()).toEqual(before);
  });
  test('address-only changes need no extra acknowledgement but still reject stale physical context',async()=>{
    const {assignment,move,edge}=await setup(),input={...move,channelId:assignment!.channelId,address:'00002'},preview=await channels.preview(1,input);expect(preview.wiringImpact?.requiresConfirmation).toBe(false);
    await writer.updateConnection(1,edge.id,{kind:'jumper',requestKey:randomUUID(),expectedUpdatedAt:edge.updatedAt,changes:{description:'Уточнено'}},1);
    await expect(channels.assign(1,{...input,previewToken:preview.previewToken,requestKey:randomUUID()},1)).rejects.toMatchObject({code:'IO_PREVIEW_STALE'});
    const fresh=await channels.preview(1,input),before=await snapshot();expect((await channels.assign(1,{...input,previewToken:fresh.previewToken,requestKey:randomUUID()},1)).address).toBe('00002');expect(await snapshot()).toEqual(before);
  });
  test('shared circuit membership without a parent stamp invalidates preview; physical totals are unique',async()=>{
    const {move,edge}=await setup(),preview=await channels.preview(1,move);
    const extra=await writer.createCircuit(1,{requestKey:randomUUID(),content:{kind:'power',label:'002',instanceIds:[],connectionIds:[edge.id],description:null}},1);
    await expect(channels.assign(1,{...move,previewToken:preview.previewToken,requestKey:randomUUID(),wiringConfirmation:'СОХРАНИТЬ ФИЗИЧЕСКУЮ ПРОВОДКУ'},1)).rejects.toMatchObject({code:'IO_PREVIEW_STALE'});
    const fresh=await channels.preview(1,move);expect(fresh.wiringImpact?.counts).toMatchObject({circuits:2,connections:1,points:2});expect(fresh.wiringImpact?.circuits.some(row=>row.id===extra.id)).toBe(true);
    await database.query('INSERT INTO wire_circuit_instances(project_id,circuit_id,instance_id) SELECT 1,:circuit,id FROM signal_instances WHERE project_id=1 LIMIT 1',{replacements:{circuit:extra.id}});
    await expect(channels.assign(1,{...move,previewToken:fresh.previewToken,requestKey:randomUUID(),wiringConfirmation:'СОХРАНИТЬ ФИЗИЧЕСКУЮ ПРОВОДКУ'},1)).rejects.toMatchObject({code:'IO_PREVIEW_STALE'});
  });
  test('confirmed proposal preserves physical rows and is repeat-safe after acknowledgement loss',async()=>{
    const {signal,controller}=await setup(false),input={controllerId:controller.id,instanceIds:[signal.id],allowPartial:false},preview=await proposals.preview(1,input),before=await snapshot(),body={...input,previewToken:preview.previewToken,requestKey:randomUUID(),wiringConfirmation:'СОХРАНИТЬ ФИЗИЧЕСКУЮ ПРОВОДКУ' as const},result=await proposals.apply(1,body,1);
    expect(result.assignments).toHaveLength(1);expect(await snapshot()).toEqual(before);expect(await proposals.apply(1,body,1)).toEqual(result);expect(await snapshot()).toEqual(before);
  });
  test('late assignment failure rolls back I/O, audit and receipt without touching physical rows',async()=>{
    const {move,signal}=await setup(),previous=await channels.forInstance(1,signal.id),before=await snapshot(),preview=await channels.preview(1,move),body={...move,previewToken:preview.previewToken,requestKey:randomUUID(),wiringConfirmation:'СОХРАНИТЬ ФИЗИЧЕСКУЮ ПРОВОДКУ' as const};
    await database.query("CREATE TRIGGER reject_io_audit BEFORE INSERT ON io_audit_events BEGIN SELECT RAISE(ABORT,'Synthetic late failure'); END");
    await expect(channels.assign(1,body,1)).rejects.toThrow();expect(await channels.forInstance(1,signal.id)).toEqual(previous);expect(await snapshot()).toEqual(before);
    expect(await database.query('SELECT * FROM engineering_operation_results WHERE request_key=:key',{replacements:{key:body.requestKey},type:QueryTypes.SELECT})).toEqual([]);
    await database.query('DROP TRIGGER reject_io_audit');expect((await channels.assign(1,body,1)).channelId).toBe(move.channelId);
  });
  test('unbound contacts on the proposed channel also require confirmation',async()=>{
    const {move,circuit,edge,to,targets}=await setup();await writer.updateCircuit(1,circuit.id,{requestKey:randomUUID(),expectedUpdatedAt:circuit.updatedAt,changes:{instanceIds:[],connectionIds:[]}},1);
    await writer.updateConnection(1,edge.id,{kind:'jumper',requestKey:randomUUID(),expectedUpdatedAt:edge.updatedAt,changes:{fromPointId:null,toPointId:null}},1);
    const point=await writer.createPoint(1,{requestKey:randomUUID(),content:{kind:'channel',channelId:targets[1].id,label:'09',description:null}},1),preview=await channels.preview(1,move);
    expect(preview.wiringImpact?.pointIds).toEqual([to.id,point.id].sort());expect(preview.wiringImpact?.counts.connections).toBe(0);
    await expect(channels.assign(1,{...move,previewToken:preview.previewToken,requestKey:randomUUID()},1)).rejects.toMatchObject({code:'IO_WIRING_CONFIRMATION_REQUIRED'});
  });
  test('oversized circuit scope fails explicitly instead of returning partial impact',async()=>{
    const {signal,move}=await setup();await database.transaction(async transaction=>{for(let n=0;n<5000;n++){const id=randomUUID();await database.query("INSERT INTO wire_circuits(id,project_id,label,kind,created_by,created_at,updated_at) VALUES(:id,1,:label,'power',1,'now','now')",{replacements:{id,label:'limit-'+n},transaction});await database.query('INSERT INTO wire_circuit_instances(project_id,circuit_id,instance_id) VALUES(1,:id,:instance)',{replacements:{id,instance:signal.id},transaction});}});
    await expect(channels.preview(1,move)).rejects.toMatchObject({statusCode:422,code:'WIRING_IMPACT_TOO_LARGE'});
  });

  test('project HTTP routes enforce preview/auth/body/confirmation and preserve archive replay',async()=>{
    const {move,assignment}=await setup(),uploads=path.join(directory,'uploads');fs.mkdirSync(uploads);const app=express();app.use(express.json());app.use(attachRequestContext);app.use('/api/v2/projects',createProjectV2Router(database,uploads));app.use(errorHandler);
    const prefix='/api/v2/projects/1/io',auth='Bearer engineer',stamp={expectedUpdatedAt:assignment!.updatedAt};
    await request(app).post(prefix+'/assignments/'+assignment!.id+'/unassign/preview').send(stamp).expect(401);
    const unassign=await request(app).post(prefix+'/assignments/'+assignment!.id+'/unassign/preview').set('Authorization',auth).send(stamp).expect(200);expect(unassign.body.wiringImpact.requiresConfirmation).toBe(true);
    await request(app).post(prefix+'/assignments/'+assignment!.id+'/unassign/preview').set('Authorization',auth).send({...stamp,actorId:999}).expect(400);
    await request(app).post('/api/v2/projects/2/io/assignments/'+assignment!.id+'/unassign/preview').set('Authorization',auth).send(stamp).expect(404);
    const preview=await request(app).post(prefix+'/assignments/preview').set('Authorization',auth).send(move).expect(200),body={...move,previewToken:preview.body.previewToken,requestKey:randomUUID()};
    const missing=await request(app).post(prefix+'/assignments/apply').set('Authorization',auth).send(body).expect(409);expect(missing.body.error).toMatchObject({code:'IO_WIRING_CONFIRMATION_REQUIRED',requestId:expect.any(String)});
    await request(app).post(prefix+'/assignments/apply').set('Authorization',auth).send({...body,wiringConfirmation:'да'}).expect(400);
    await request(app).post(prefix+'/assignments/apply').set('Authorization',auth).send({...body,wiringConfirmation:'СОХРАНИТЬ ФИЗИЧЕСКУЮ ПРОВОДКУ',actorId:99}).expect(400);
    const confirmed={...body,wiringConfirmation:'СОХРАНИТЬ ФИЗИЧЕСКУЮ ПРОВОДКУ'},result=await request(app).post(prefix+'/assignments/apply').set('Authorization',auth).send(confirmed).expect(200);
    await database.query("UPDATE projects SET status='archived' WHERE id=1");
    await request(app).post(prefix+'/assignments/preview').set('Authorization',auth).send(move).expect(200);
    expect((await request(app).post(prefix+'/assignments/apply').set('Authorization',auth).send(confirmed).expect(200)).body).toEqual(result.body);
    await request(app).post(prefix+'/assignments/apply').set('Authorization',auth).send({...confirmed,requestKey:randomUUID()}).expect(409);
  });
  test('legacy schema without physical tables preserves the former I/O behavior',async()=>{
    const old=await engineeringFixture(path.join(directory,'legacy.sqlite'),18);
    try{expect(await old.transaction(transaction=>new WiringChannelImpact(old).snapshot(1,[randomUUID()],[randomUUID()],true,transaction))).toBeNull();}finally{await old.close();}
  });
  test('combined scope above 20000 unique rows fails even when each kind remains within 5000',async()=>{
    const {signal,move}=await setup();await database.transaction(async transaction=>{
      await database.query('CREATE TEMP TABLE impact_nums AS WITH RECURSIVE nums(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM nums WHERE n<4999) SELECT n FROM nums',{transaction});
      await database.query("INSERT INTO wire_circuits(id,project_id,label,kind,created_by,created_at,updated_at) SELECT '88888888-8888-4888-8888-'||printf('%012d',n),1,'total-'||n,'power',1,'now','now' FROM impact_nums",{transaction});
      await database.query("INSERT INTO wire_connections(id,project_id,kind,sharing_kind,created_by,created_at,updated_at) SELECT '99999999-9999-4999-8999-'||printf('%012d',n),1,'jumper','exclusive',1,'now','now' FROM impact_nums",{transaction});
      await database.query("INSERT INTO wire_circuit_connections SELECT 1,'88888888-8888-4888-8888-'||printf('%012d',n),'99999999-9999-4999-8999-'||printf('%012d',n) FROM impact_nums",{transaction});
      await database.query("INSERT INTO wire_circuit_instances SELECT 1,'88888888-8888-4888-8888-'||printf('%012d',n),:instance FROM impact_nums",{replacements:{instance:signal.id},transaction});
    });await expect(channels.preview(1,move)).rejects.toMatchObject({code:'WIRING_IMPACT_TOO_LARGE'});
  });
});
