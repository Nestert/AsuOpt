import { VersionedMigration } from './types';
export const deviceImports:VersionedMigration={
  version:11,name:'device-imports',revision:'device-imports-v1',
  async up({database,transaction}) {
    await database.query(`CREATE TABLE import_sessions(
      id TEXT PRIMARY KEY,project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      filename TEXT NOT NULL,format TEXT NOT NULL CHECK(format IN ('csv','xlsx')),sha256 TEXT NOT NULL,
      source BLOB NOT NULL,created_by INTEGER NOT NULL,created_at TEXT NOT NULL,
      preview_token TEXT,preview TEXT,job_id TEXT REFERENCES background_jobs(id) ON DELETE SET NULL
    )`,{transaction});
    await database.query('CREATE INDEX idx_import_sessions_project ON import_sessions(project_id,created_at,id)',{transaction});
  },
};
