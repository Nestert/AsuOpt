import fs from 'fs';
import os from 'os';
import path from 'path';
import { QueryTypes } from 'sequelize';
import { engineeringFixture } from './fixtures/engineering';
import { migrations, runVersionedMigrations } from '../src/migrations/runner';

test('016 preserves legacy jobs, import links, custom objects and requester uncertainty during offline rebuild',async()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'asuopt-job-migration-'));
  const database=await engineeringFixture(path.join(directory,'test.sqlite'),15);
  const select=(sql:string)=>database.query(sql,{type:QueryTypes.SELECT});
  try{
    await database.query("INSERT INTO background_jobs(id,project_id,kind,idempotency_key,payload,state,stage,result,error,attempts,created_at,updated_at) VALUES('old-job',1,'device_import','old-key','{}','failed','failed','{\"rows\":[{\"designation\":\"0001\"}]}','Кириллица',2,'before','before')");
    await database.query("INSERT INTO import_sessions(id,project_id,filename,format,sha256,source,created_by,created_at,job_id) VALUES('old-session',1,'0001.csv','csv','hash',X'30303031',1,'before','old-job')");
    await database.query('CREATE INDEX legacy_stage_index ON background_jobs(stage)');
    await database.query("CREATE TRIGGER legacy_stage_guard BEFORE UPDATE ON background_jobs WHEN NEW.stage='reject' BEGIN SELECT RAISE(ABORT,'legacy guard'); END");
    const original=await select('SELECT * FROM background_jobs'),session=await select('SELECT * FROM import_sessions');
    expect(await runVersionedMigrations(database,migrations.filter(migration=>migration.version<=16))).toEqual([16]);
    expect(await select('SELECT * FROM background_jobs')).toEqual(original.map(row=>({...row,created_by:null,parent_job_id:null})));
    expect(await select('SELECT * FROM import_sessions')).toEqual(session);
    expect(await select("SELECT name FROM sqlite_master WHERE name IN ('legacy_stage_index','legacy_stage_guard') ORDER BY name")).toEqual([{name:'legacy_stage_guard'},{name:'legacy_stage_index'}]);
    await expect(database.query("UPDATE background_jobs SET stage='reject' WHERE id='old-job'")).rejects.toMatchObject({parent:{message:expect.stringContaining('legacy guard')}});
    await database.query("UPDATE background_jobs SET state='cancel_requested' WHERE id='old-job'");
    await database.query("INSERT INTO job_notifications(project_id,job_id,user_id,created_at) VALUES(1,'old-job',1,'now')");
    await expect(database.query("INSERT INTO job_notifications(project_id,job_id,user_id,created_at) VALUES(2,'old-job',2,'now')")).rejects.toThrow();
    expect(await select('PRAGMA foreign_key_check')).toEqual([]);
    expect(await select('PRAGMA integrity_check')).toEqual([{integrity_check:'ok'}]);
    expect(await runVersionedMigrations(database,migrations.filter(migration=>migration.version<=16))).toEqual([]);
    await database.query("DELETE FROM import_sessions WHERE id='old-session'");
    await database.query("DELETE FROM background_jobs WHERE id='old-job'");
    expect(await select('SELECT * FROM job_notifications')).toEqual([]);
  }finally{await database.close();fs.rmSync(directory,{recursive:true,force:true});}
});
