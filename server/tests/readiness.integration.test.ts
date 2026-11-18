import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import express from 'express';
import request from 'supertest';
import { QueryTypes, Sequelize } from 'sequelize';
import { engineeringFixture } from './fixtures/engineering';
import { canonicalSchemaCheck } from '../src/services/CanonicalSchema';
import { randomUUID } from 'crypto';
import { ProjectRevisions } from '../src/services/ProjectRevisions';
import { ServerReadiness } from '../src/services/ServerReadiness';
import { backgroundQueue } from '../src/services/BackgroundQueue';
import { createHealthRouter } from '../src/routes/healthRoutes';
import { attachRequestContext } from '../src/middleware/requestContext';
const dependencies=()=>Promise.resolve([{name:'node',ready:true,code:'OK'},{name:'pdf_worker',ready:true,code:'OK'},{name:'pdf_export',ready:true,code:'OK'}]);
describe('readiness uses actual file-backed schema and leaves engineering data unchanged',()=>{
 let database:Sequelize,directory:string,root:string;
 beforeEach(async()=>{directory=await fs.mkdtemp(path.join(os.tmpdir(),'asuopt-readiness-'));root=path.join(directory,'uploads');await fs.mkdir(path.join(root,'documents/5'),{recursive:true});await fs.writeFile(path.join(root,'documents/5/v1.pdf'),'first');await fs.writeFile(path.join(root,'documents/5/v2.pdf'),'second');database=await engineeringFixture(path.join(directory,'database.sqlite'));await database.query('CREATE TABLE users(id INTEGER PRIMARY KEY,username TEXT,email TEXT,password TEXT,role TEXT,is_active INTEGER,created_at TEXT,updated_at TEXT)');});
 afterEach(async()=>{await backgroundQueue(database).stop();await database.close();await fs.rm(directory,{recursive:true,force:true});});
 it('checks the complete migration revision and required physical tables, columns and indexes',async()=>{
  expect(await canonicalSchemaCheck(database)).toMatchObject({ready:true,code:'OK',details:{version:24}});
  await database.query("UPDATE schema_migrations SET checksum='changed' WHERE version=12");expect(await canonicalSchemaCheck(database)).toMatchObject({ready:false,code:'MIGRATION_REVISION_MISMATCH'});
  await database.query('DELETE FROM schema_migrations WHERE version=12');expect(await canonicalSchemaCheck(database)).toMatchObject({ready:false,code:'MIGRATIONS_REQUIRED'});
 });
 it('rejects forged migration history over a damaged physical schema',async()=>{
  await database.query('DROP INDEX idx_kips_device_reference');expect(await canonicalSchemaCheck(database)).toMatchObject({ready:false,code:'SCHEMA_INDEX_MISSING'});await database.query('CREATE UNIQUE INDEX idx_kips_device_reference ON kips(id)');expect(await canonicalSchemaCheck(database)).toMatchObject({ready:false,code:'SCHEMA_INDEX_MISMATCH'});await database.query('DROP TABLE maintenance_operations');expect(await canonicalSchemaCheck(database)).toMatchObject({ready:false,code:'SCHEMA_TABLE_MISSING'});
 });
 it('requires the session indexes after account migration',async()=>{
  await database.query('DROP INDEX idx_auth_sessions_user_created');
  expect(await canonicalSchemaCheck(database)).toMatchObject({ready:false,code:'SCHEMA_INDEX_MISSING',details:{name:'idx_auth_sessions_user_created'}});
 });
 it('rejects missing conductor exclusivity and sharing guards',async()=>{
  await database.query('DROP INDEX idx_wire_core_connection');expect(await canonicalSchemaCheck(database)).toMatchObject({ready:false,code:'SCHEMA_INDEX_MISSING',details:{name:'idx_wire_core_connection'}});
  await database.query('CREATE UNIQUE INDEX idx_wire_core_connection ON wire_connections(project_id,core_id) WHERE core_id IS NOT NULL');
  await database.query('DROP TRIGGER wire_membership_insert_guard');expect(await canonicalSchemaCheck(database)).toMatchObject({ready:false,code:'SCHEMA_TRIGGER_MISSING',details:{name:'wire_membership_insert_guard'}});
 });
 it('requires the background processor and both handlers to be running',async()=>{
  const readiness=new ServerReadiness(database,root,{dependencies,cacheMs:0});expect((await readiness.check()).checks.find(check=>check.name==='background')?.ready).toBe(false);const queue=backgroundQueue(database);queue.register('document_comparison',{run:async()=>({result:{}})});queue.register('device_import',{run:async()=>({result:{}})});await queue.start();expect((await readiness.check()).status).toBe('ready');await queue.stop();expect((await readiness.check()).status).toBe('not_ready');
 });
 it('shares an in-flight dependency check, caches it and does not create engineering rows',async()=>{
  const before=await database.query('SELECT * FROM device_references ORDER BY id',{type:QueryTypes.SELECT}),check=jest.fn(dependencies),readiness=new ServerReadiness(database,root,{dependencies:check,queue:()=>true,cacheMs:0});const [first,second]=await Promise.all([readiness.check(),readiness.check()]);expect(first).toEqual(second);expect(first.status).toBe('ready');await readiness.check();expect(check).toHaveBeenCalledTimes(1);expect(await database.query('SELECT * FROM device_references ORDER BY id',{type:QueryTypes.SELECT})).toEqual(before);expect(await fs.readdir(root)).toEqual(['documents']);expect(await database.query('SELECT * FROM maintenance_operations',{type:QueryTypes.SELECT})).toEqual([]);
 });
 it('rejects a read-only database and missing storage even when dependencies are available',async()=>{
  const readonly=new Sequelize({dialect:'sqlite',storage:path.join(directory,'database.sqlite'),dialectOptions:{mode:1},logging:false});try{const result=await new ServerReadiness(readonly,path.join(directory,'missing'),{dependencies,queue:()=>true}).check();expect(result.status).toBe('not_ready');expect(result.checks).toEqual(expect.arrayContaining([expect.objectContaining({name:'database_write',ready:false}),expect.objectContaining({name:'storage',ready:false})]));expect(await fs.readdir(directory)).not.toContain('missing');}finally{await readonly.close();}
 });
 it('reports missing PDF dependencies as not ready without exposing process paths or errors',async()=>{
  const readiness=new ServerReadiness(database,root,{dependencies:async()=>[{name:'pdf_worker',ready:false,code:'PDF_WORKER_UNAVAILABLE'}],queue:()=>true});const app=express();app.use(attachRequestContext);app.use('/api/health',createHealthRouter(readiness));await request(app).get('/api/health/live').expect(200,{status:'alive'});const failed=await request(app).get('/api/health/ready').expect(503);expect(failed.body.error).toMatchObject({code:'SERVER_NOT_READY',requestId:expect.any(String)});expect(failed.headers['cache-control']).toBe('no-store');expect(JSON.stringify(failed.body)).not.toContain(directory);
 });
 it('detects missing or changed document files without exposing their paths',async()=>{
  await fs.unlink(path.join(root,'documents/5/v1.pdf'));let result=await new ServerReadiness(database,root,{dependencies,queue:()=>true}).check();expect(result.checks).toContainEqual({name:'document_files',ready:false,code:'DOCUMENT_FILES_UNAVAILABLE'});await fs.writeFile(path.join(root,'documents/5/v1.pdf'),'first');await database.query("UPDATE document_versions SET sha256='wrong' WHERE id=7");result=await new ServerReadiness(database,root,{dependencies,queue:()=>true}).check();expect(result.status).toBe('not_ready');
 });
 it('checks files retained by immutable revisions after source files are intact',async()=>{
  await database.query("INSERT INTO users(id,username) VALUES(1,'engineer')");
  const revisions = new ProjectRevisions(database,root), revision = await revisions.create(1,{name:'Выпуск',comment:'',requestKey:randomUUID()},1);
  const check = () => new ServerReadiness(database,root,{dependencies,queue:()=>true}).check();
  expect((await check()).status).toBe('ready');
  await fs.unlink((await revisions.download(1,revision.id,9)).file);
  expect((await check()).checks).toContainEqual({name:'document_files',ready:false,code:'DOCUMENT_FILES_UNAVAILABLE'});
 });
 it('never reuses a cached ready result while the server is stopping',async()=>{
  let accepting=true;const readiness=new ServerReadiness(database,root,{dependencies,queue:()=>true,accepting:()=>accepting});expect((await readiness.check()).status).toBe('ready');accepting=false;expect(await readiness.check()).toMatchObject({status:'not_ready',checks:[{name:'server',ready:false,code:'SERVER_NOT_ACCEPTING'}]});
 });
});
