import type { VersionedMigration } from './types';

export const commissioning: VersionedMigration = {
  version: 29, name: 'project-commissioning', revision: 'project-commissioning-v1',
  async up({ database, transaction }) {
    await database.query(`CREATE TABLE commissioning_sheets (
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      id TEXT NOT NULL,
      stage TEXT NOT NULL CHECK(stage IN ('fat','sat','commissioning')),
      PRIMARY KEY(project_id,id)
    )`, { transaction });
    await database.query(`CREATE TABLE commissioning_versions (
      project_id INTEGER NOT NULL,
      sheet_id TEXT NOT NULL,
      version INTEGER NOT NULL CHECK(typeof(version)='integer' AND version>0),
      id TEXT NOT NULL,
      release_id TEXT NOT NULL REFERENCES project_revisions(id) ON DELETE RESTRICT,
      name TEXT NOT NULL,
      actor_id INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL,
      request_hash TEXT NOT NULL CHECK(length(request_hash)=64),
      PRIMARY KEY(project_id,sheet_id,version),
      FOREIGN KEY(project_id,sheet_id) REFERENCES commissioning_sheets(project_id,id) ON DELETE CASCADE
    )`, { transaction });
    await database.query(`CREATE TABLE commissioning_cases (
      project_id INTEGER NOT NULL,
      sheet_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      id TEXT NOT NULL,
      ordinal INTEGER NOT NULL CHECK(typeof(ordinal)='integer' AND ordinal>=0),
      snapshot_json TEXT NOT NULL CHECK(json_valid(snapshot_json) AND json_type(snapshot_json)='object'),
      fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
      baseline_json TEXT NOT NULL CHECK(json_valid(baseline_json) AND json_type(baseline_json)='object'),
      PRIMARY KEY(project_id,sheet_id,version,id),
      FOREIGN KEY(project_id,sheet_id,version) REFERENCES commissioning_versions(project_id,sheet_id,version) ON DELETE CASCADE
    )`, { transaction });
    await database.query(`CREATE TABLE commissioning_attempts (
      project_id INTEGER NOT NULL,
      sheet_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      case_id TEXT NOT NULL,
      id TEXT NOT NULL,
      sequence INTEGER NOT NULL CHECK(typeof(sequence)='integer' AND sequence>0),
      outcome TEXT NOT NULL CHECK(outcome IN ('passed','failed')),
      actual TEXT NOT NULL,
      performed_at TEXT NOT NULL,
      performer_id INTEGER NOT NULL REFERENCES users(id),
      performer_name TEXT NOT NULL,
      evidence_json TEXT CHECK(evidence_json IS NULL OR (json_valid(evidence_json) AND json_type(evidence_json)='object')),
      note TEXT,
      actor_id INTEGER NOT NULL REFERENCES users(id),
      recorded_at TEXT NOT NULL,
      request_hash TEXT NOT NULL CHECK(length(request_hash)=64),
      PRIMARY KEY(project_id,id),
      FOREIGN KEY(project_id,sheet_id,version,case_id) REFERENCES commissioning_cases(project_id,sheet_id,version,id) ON DELETE CASCADE
    )`, { transaction });
    await database.query('CREATE UNIQUE INDEX idx_commissioning_version_request ON commissioning_versions(project_id,id)', { transaction });
    await database.query('CREATE UNIQUE INDEX idx_commissioning_case_ordinal ON commissioning_cases(project_id,sheet_id,version,ordinal)', { transaction });
    await database.query('CREATE UNIQUE INDEX idx_commissioning_attempt_sequence ON commissioning_attempts(project_id,sheet_id,version,case_id,sequence)', { transaction });
    await database.query(`CREATE TRIGGER commissioning_release_project BEFORE INSERT ON commissioning_versions
      WHEN NOT EXISTS(SELECT 1 FROM project_revisions r WHERE r.id=NEW.release_id AND r.project_id=NEW.project_id)
      BEGIN SELECT RAISE(ABORT,'Commissioning release must belong to the project'); END`, { transaction });
    for (const table of ['commissioning_sheets','commissioning_versions','commissioning_cases','commissioning_attempts']) {
      await database.query(`CREATE TRIGGER ${table}_immutable BEFORE UPDATE ON ${table}
        BEGIN SELECT RAISE(ABORT,'Commissioning records cannot be changed'); END`, { transaction });
    }
  },
};
