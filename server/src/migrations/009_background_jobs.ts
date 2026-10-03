import { VersionedMigration } from './types';

export const backgroundJobs: VersionedMigration = {
  version: 9, name: 'background-jobs', revision: 'background-jobs-v1',
  async up({ database, transaction }) {
    await database.query(`CREATE TABLE background_jobs (
      id TEXT PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK(kind IN ('document_comparison','device_import')), subject_id INTEGER,
      idempotency_key TEXT NOT NULL, payload TEXT NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('queued','running','completed','failed')) DEFAULT 'queued',
      stage TEXT NOT NULL DEFAULT 'queued', completed INTEGER NOT NULL DEFAULT 0 CHECK(completed>=0),
      total INTEGER NOT NULL DEFAULT 0 CHECK(total>=completed), attempts INTEGER NOT NULL DEFAULT 0,
      result TEXT, error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      UNIQUE(project_id,kind,idempotency_key)
    )`, { transaction });
    await database.query('CREATE INDEX idx_background_jobs_pending ON background_jobs(state,created_at,id)', { transaction });
  },
};
