import { QueryTypes } from 'sequelize';
import { extendSqliteTable } from './sqliteTable';
import { VersionedMigration } from './types';

export const projectCopyOrigins: VersionedMigration = {
  version: 22, name: 'project-copy-origins', revision: 'project-copy-origins-v1',
  async up(context) {
    const { database, transaction } = context;
    const [definition] = await database.query<{ sql: string }>("SELECT sql FROM sqlite_master WHERE name='device_references' AND type='table'", { transaction, type: QueryTypes.SELECT });
    if (!/\bAUTOINCREMENT\b/i.test(definition.sql)) {
      let changed = false;
      await extendSqliteTable(context, 'device_references', [], false, column => column.replace(
        /^((?:id|`id`|"id"|\[id\])\s+INTEGER\s+PRIMARY\s+KEY)\b/i,
        (_, primaryKey: string) => { changed = true; return primaryKey + ' AUTOINCREMENT'; },
      ));
      if (!changed) throw new Error('DeviceReference must use an INTEGER PRIMARY KEY');
    }
    const [highest] = await database.query<{ id: number }>(`SELECT MAX(
      COALESCE((SELECT MAX(id) FROM device_references),0),
      COALESCE((SELECT MAX(device_id) FROM device_audit_events),0),
      COALESCE((SELECT MAX(json_extract(d.value,'$.device.id')) FROM project_revisions r,json_each(r.snapshot_json,'$.data.devices') d),0)
    ) AS id`, { transaction, type: QueryTypes.SELECT });
    await database.query("UPDATE sqlite_sequence SET seq=MAX(seq,:id) WHERE name='device_references'", { transaction, replacements: highest });
    await database.query("INSERT INTO sqlite_sequence(name,seq) SELECT 'device_references',:id WHERE NOT EXISTS(SELECT 1 FROM sqlite_sequence WHERE name='device_references')", { transaction, replacements: highest });
    await database.query(`CREATE TABLE project_origin_groups (
      project_id INTEGER PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
      family_id TEXT NOT NULL CHECK(length(family_id)=36)
    )`, { transaction });
    await database.query('CREATE INDEX idx_project_origin_family ON project_origin_groups(family_id,project_id)', { transaction });
    // A released snapshot can still refer to an old device after its live row is removed.
    await database.query(`CREATE TABLE project_device_origins (
      project_id INTEGER NOT NULL REFERENCES project_origin_groups(project_id) ON DELETE CASCADE,
      device_id INTEGER NOT NULL CHECK(device_id>0),
      origin_id TEXT NOT NULL CHECK(length(origin_id)=36),
      PRIMARY KEY(project_id,device_id), UNIQUE(project_id,origin_id)
    )`, { transaction });
  },
};
