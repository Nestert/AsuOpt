import { VersionedMigration } from './types';
export const importHistory:VersionedMigration = {
  version:15,name:'import-history',revision:'import-history-v1',
  async up({database,transaction}) {
    await database.query('ALTER TABLE import_sessions ADD COLUMN retired_at TEXT',{transaction});
    await database.query(`CREATE TABLE import_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,format TEXT NOT NULL CHECK(format IN ('csv','xlsx')),
      config_json TEXT NOT NULL,columns_json TEXT NOT NULL,created_by INTEGER NOT NULL,
      created_at TEXT NOT NULL,updated_at TEXT NOT NULL,
      UNIQUE(project_id,name)
    )`,{transaction});
    await database.query('CREATE INDEX idx_import_profiles_project ON import_profiles(project_id,name,id)',{transaction});
  },
};
