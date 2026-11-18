import { VersionedMigration } from './types';

export const estimateVariants: VersionedMigration = {
  version: 23, name: 'estimate-variants', revision: 'estimate-variants-v1',
  async up({ database, transaction }) {
    await database.query(`CREATE TABLE project_estimate_variants (
      id TEXT PRIMARY KEY NOT NULL,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 255),
      version INTEGER NOT NULL CHECK(typeof(version)='integer' AND version>0),
      content_json TEXT NOT NULL CHECK(json_valid(content_json) AND json_type(content_json)='object'),
      created_by INTEGER NOT NULL, updated_by INTEGER NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    )`, { transaction });
    await database.query('CREATE INDEX idx_estimate_variants_project_updated ON project_estimate_variants(project_id,updated_at DESC,id)', { transaction });
  },
};
