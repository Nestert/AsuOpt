import express from 'express';
import request from 'supertest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';
import { Sequelize, QueryTypes } from 'sequelize';
import { engineeringFixture } from './fixtures/engineering';
import { createProjectV2Router } from '../src/routes/projectV2Routes';
import { attachRequestContext } from '../src/middleware/requestContext';
import { errorHandler } from '../src/middleware/errorHandler';
import { WiringWriter } from '../src/services/WiringWriter';
import { WiringDeletion } from '../src/services/WiringDeletion';
jest.mock('../src/middleware/auth',()=>({authenticateToken:(req:express.Request,res:express.Response,next:express.NextFunction)=>{if(req.headers.authorization==='Bearer engineer'){req.user={id:1,role:'user',username:'engineer',email:'test@example.invalid'};next();}else res.status(401).end();}}));
describe('project wiring history preserves actual historical payloads',()=>{
  let database:Sequelize,directory:string,app:express.Express,writer:WiringWriter;
  const prefix='/api/v2/projects/1/wiring/history',auth='Bearer engineer';
  beforeEach(async()=>{directory=fs.mkdtempSync(path.join(os.tmpdir(),'asuopt-wire-history-'));database=await engineeringFixture(path.join(directory,'db.sqlite'));writer=new WiringWriter(database);const uploads=path.join(directory,'uploads');fs.mkdirSync(uploads);app=express();app.use(express.json());app.use(attachRequestContext);app.use('/api/v2/projects',createProjectV2Router(database,uploads));app.use(errorHandler);});
  afterEach(async()=>{await database.close();fs.rmSync(directory,{recursive:true,force:true});});
  const cable=(label:string,project=1)=>writer.createCable(project,{requestKey:randomUUID(),content:{label,manufacturer:null,article:null,description:null,lengthM:null,lengthSource:null},cores:[]},1);
  const snapshot=()=>database.query('SELECT * FROM wire_audit_events ORDER BY id',{type:QueryTypes.SELECT});
  test('returns a stable Page with author, operation, literal search and exact raw before/after',async()=>{
    const item=await cable('0001_%'),updated=await writer.updateCable(1,item.id,{requestKey:randomUUID(),expectedUpdatedAt:item.updatedAt,changes:{label:'0002',lengthM:0}},1);await cable('0003');await cable('0001_%',2);
    await database.query("UPDATE wire_audit_events SET created_at='2026-10-09T00:00:00.000Z'");
    const raw=await database.query<{id:string;actor_id:number;operation_id:string;before_json:string|null;after_json:string|null}>('SELECT * FROM wire_audit_events WHERE project_id=1 ORDER BY created_at DESC,id DESC',{type:QueryTypes.SELECT}),before=await snapshot(),first=await request(app).get(prefix+'?limit=1').set('Authorization',auth).expect(200),second=await request(app).get(prefix+'?limit=1&offset=1').set('Authorization',auth).expect(200);
    expect(first.body).toMatchObject({total:3,limit:1,offset:0,items:[{id:raw[0].id,projectId:1,actorId:1,operationId:raw[0].operation_id,entityPresent:true}]});expect(second.body.items[0].id).toBe(raw[1].id);
    expect(first.body.items[0].before).toEqual(raw[0].before_json===null?null:JSON.parse(raw[0].before_json));expect(first.body.items[0].after).toEqual(JSON.parse(raw[0].after_json!));
    const chosen=await request(app).get(prefix).query({entityKind:'cable',entityId:item.id}).set('Authorization',auth).expect(200);expect(chosen.body.total).toBe(2);expect(chosen.body.items.find((row:{action:string})=>row.action==='update').labelAtEvent).toBe(updated.label);
    const literal=await request(app).get(prefix).query({q:'0001_%'}).set('Authorization',auth).expect(200);expect(literal.body.total).toBe(2);expect(literal.body.items.every((row:{entityId:string})=>row.entityId===item.id)).toBe(true);expect(await snapshot()).toEqual(before);
  });
  test('deleted entities remain visible with their historical label and original JSON',async()=>{
    const item=await cable('0001-Удалённый'),deletion=new WiringDeletion(database),preview=await deletion.preview(1,'cable',item.id,{expectedUpdatedAt:item.updatedAt});await deletion.remove(1,'cable',item.id,{expectedUpdatedAt:item.updatedAt,previewToken:preview.previewToken,confirmation:'УДАЛИТЬ ОБЪЕКТ ПРОВОДКИ',requestKey:randomUUID()},1);
    const result=await request(app).get(prefix).query({entityKind:'cable',entityId:item.id}).set('Authorization',auth).expect(200);expect(result.body.total).toBe(2);expect(result.body.items.every((row:{entityPresent:boolean;labelAtEvent:string})=>!row.entityPresent&&row.labelAtEvent==='0001-Удалённый')).toBe(true);expect(result.body.items.find((row:{action:string})=>row.action==='delete').after).toBeNull();
  });
  test('older payload shape and absent historical labels remain exact instead of using the current label',async()=>{
    const item=await cable('Нынешняя подпись'),payload={legacy_field:'0001',length_m:0,removedField:['Кириллица',null]},operation=randomUUID();
    await database.query('UPDATE wire_audit_events SET after_json=:payload,operation_id=:operation WHERE entity_id=:id',{replacements:{payload:JSON.stringify(payload),operation,id:item.id}});
    const result=await request(app).get(prefix).query({entityId:item.id}).set('Authorization',auth).expect(200);expect(result.body.items[0]).toMatchObject({after:payload,labelAtEvent:null,operationId:operation,entityPresent:true});
  });
  test('authentication, strict filters, foreign scope and archive reads do not write history',async()=>{
    const item=await cable('0001'),before=await snapshot();await request(app).get(prefix).expect(401);await request(app).get(prefix).query({entityId:'bad'}).set('Authorization',auth).expect(400);await request(app).get(prefix).query({entityKind:'invented'}).set('Authorization',auth).expect(400);await request(app).get(prefix).query({actorId:99}).set('Authorization',auth).expect(400);
    const foreign=await request(app).get('/api/v2/projects/2/wiring/history').query({entityId:item.id}).set('Authorization',auth).expect(200);expect(foreign.body.total).toBe(0);
    await request(app).get('/api/v2/projects/999/wiring/history').set('Authorization',auth).expect(404);await request(app).get(prefix).query({limit:101}).set('Authorization',auth).expect(400);
    await database.query("UPDATE projects SET status='archived' WHERE id=1");const read=await request(app).get(prefix).set('Authorization',auth).expect(200);expect(read.body.total).toBe(1);expect(await snapshot()).toEqual(before);
  });
});
