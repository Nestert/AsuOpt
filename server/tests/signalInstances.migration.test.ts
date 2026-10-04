import fs from 'fs';
import os from 'os';
import path from 'path';
import { QueryTypes } from 'sequelize';
import { engineeringFixture } from './fixtures/engineering';
import { migrations, runVersionedMigrations } from '../src/migrations/runner';
test('017 preserves nonempty aggregate engineering data and adds no inferred instances',async()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'asuopt-signal-migration-')),database=await engineeringFixture(path.join(directory,'fixture.sqlite'),16),select=(sql:string)=>database.query(sql,{type:QueryTypes.SELECT});
  try{
    const tables=['device_references','device_signals','signals','kips','zras','device_signal_overrides','device_audit_events','documents','document_versions'],before=new Map<string,unknown>();for(const name of tables)before.set(name,await select(`SELECT * FROM ${name}`));
    await database.query('CREATE INDEX legacy_signal_count ON device_signals(count)');await database.query("CREATE TRIGGER legacy_signal_guard BEFORE UPDATE ON device_signals WHEN NEW.count=999 BEGIN SELECT RAISE(ABORT,'legacy count guard'); END");
    expect(await runVersionedMigrations(database,migrations.filter(migration=>migration.version<=17))).toEqual([17]);for(const name of tables)expect(await select(`SELECT * FROM ${name}`)).toEqual(before.get(name));expect(await select('SELECT * FROM signal_instances')).toEqual([]);expect(await select("SELECT name FROM sqlite_master WHERE name IN ('legacy_signal_count','legacy_signal_guard') ORDER BY name")).toHaveLength(2);expect(await runVersionedMigrations(database,migrations.filter(migration=>migration.version<=17))).toEqual([]);expect(await select('PRAGMA foreign_key_check')).toEqual([]);expect(await select('PRAGMA integrity_check')).toEqual([{integrity_check:'ok'}]);
    const base="INSERT INTO signal_instances(id,project_id,device_id,signal_id,io_type,nature,created_by,created_at,updated_at) VALUES('synthetic',1,101,11,'AI','unclassified',1,'now','now')";await database.query(base);await expect(database.query("UPDATE signal_instances SET range_min=:minimum",{replacements:{minimum:Infinity}})).rejects.toThrow();await expect(database.query("UPDATE signal_instances SET review='checked',reviewed_by=1,reviewed_at='now'")).rejects.toThrow();await expect(database.query("UPDATE signal_instances SET project_id=2")).rejects.toThrow();await expect(database.query('UPDATE device_signals SET count=999 WHERE signalId=11')).rejects.toThrow();
  }finally{await database.close();fs.rmSync(directory,{recursive:true,force:true});}
});
