import type { VersionedMigration } from './types';

export const controlLoops: VersionedMigration = {
  version: 28, name: 'project-control-loops', revision: 'project-control-loops-v1',
  async up({ database, transaction }) {
    await database.query(`CREATE TABLE control_loops (
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      id TEXT NOT NULL,
      code TEXT NOT NULL,
      code_key TEXT NOT NULL,
      PRIMARY KEY(project_id,id)
    )`, { transaction });
    await database.query(`CREATE TABLE control_loop_versions (
      project_id INTEGER NOT NULL,
      loop_id TEXT NOT NULL,
      version INTEGER NOT NULL CHECK(typeof(version)='integer' AND version>0),
      id TEXT NOT NULL,
      content_json TEXT NOT NULL CHECK(json_valid(content_json) AND json_type(content_json)='object'),
      name_key TEXT NOT NULL,
      references_json TEXT NOT NULL CHECK(json_valid(references_json) AND json_type(references_json)='object'),
      actor_id INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL,
      request_hash TEXT NOT NULL CHECK(length(request_hash)=64),
      PRIMARY KEY(project_id,loop_id,version),
      FOREIGN KEY(project_id,loop_id) REFERENCES control_loops(project_id,id) ON DELETE CASCADE
    )`, { transaction });
    await database.query(`CREATE TABLE control_loop_reviews (
      project_id INTEGER NOT NULL,
      loop_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      id TEXT NOT NULL,
      check_token TEXT NOT NULL CHECK(length(check_token)=64),
      note TEXT NOT NULL CHECK(length(trim(note)) BETWEEN 1 AND 2000),
      actor_id INTEGER NOT NULL REFERENCES users(id),
      reviewed_at TEXT NOT NULL,
      request_hash TEXT NOT NULL CHECK(length(request_hash)=64),
      PRIMARY KEY(project_id,id),
      FOREIGN KEY(project_id,loop_id,version) REFERENCES control_loop_versions(project_id,loop_id,version) ON DELETE CASCADE
    )`, { transaction });
    await database.query('CREATE UNIQUE INDEX idx_control_loop_code ON control_loops(project_id,code_key)', { transaction });
    await database.query('CREATE UNIQUE INDEX idx_control_loop_write ON control_loop_versions(project_id,id)', { transaction });
    await database.query('CREATE UNIQUE INDEX idx_control_loop_check ON control_loop_reviews(project_id,loop_id,version,check_token)', { transaction });
    for (const table of ['control_loops','control_loop_versions','control_loop_reviews']) {
      await database.query(`CREATE TRIGGER ${table}_immutable BEFORE UPDATE ON ${table}
        BEGIN SELECT RAISE(ABORT,'Control loop history cannot be changed'); END`, { transaction });
    }
  },
};
