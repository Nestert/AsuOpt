import type { VersionedMigration } from './types';

export const engineeringParameters: VersionedMigration = {
  version: 27, name: 'engineering-parameters', revision: 'engineering-parameters-v1',
  async up({ database, transaction }) {
    await database.query(`CREATE TABLE engineering_parameter_revisions (
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      id TEXT NOT NULL,
      subject_kind TEXT NOT NULL CHECK(subject_kind IN ('kip','signal','zra')),
      subject_key TEXT NOT NULL,
      device_reference_id INTEGER,
      signal_instance_id TEXT,
      revision INTEGER NOT NULL CHECK(typeof(revision)='integer' AND revision>0),
      source_json TEXT NOT NULL CHECK(json_valid(source_json) AND json_type(source_json)='object'),
      source_token TEXT NOT NULL CHECK(length(source_token)=64),
      value_json TEXT NOT NULL CHECK(json_valid(value_json) AND json_type(value_json)='object'),
      method TEXT NOT NULL CHECK(method IN ('candidate','manual','copied')),
      note TEXT,
      actor_id INTEGER NOT NULL REFERENCES users(id),
      recorded_at TEXT NOT NULL,
      request_hash TEXT NOT NULL CHECK(length(request_hash)=64),
      PRIMARY KEY(project_id,id),
      FOREIGN KEY(device_reference_id,project_id) REFERENCES device_references(id,project_id) ON DELETE CASCADE,
      FOREIGN KEY(project_id,signal_instance_id) REFERENCES signal_instances(project_id,id) ON DELETE CASCADE,
      CHECK((subject_kind='signal' AND signal_instance_id IS NOT NULL AND subject_key=signal_instance_id AND device_reference_id IS NULL) OR
        (subject_kind IN ('kip','zra') AND device_reference_id IS NOT NULL AND subject_key=CAST(device_reference_id AS TEXT) AND signal_instance_id IS NULL)),
      CHECK(method<>'manual' OR (note IS NOT NULL AND length(trim(note)) BETWEEN 1 AND 2000))
    )`, { transaction });
    await database.query(`CREATE UNIQUE INDEX idx_engineering_parameter_subject_revision
      ON engineering_parameter_revisions(project_id,subject_kind,subject_key,revision)`, { transaction });
    await database.query(`CREATE INDEX idx_engineering_parameter_device ON engineering_parameter_revisions(device_reference_id,project_id)`, { transaction });
    await database.query(`CREATE INDEX idx_engineering_parameter_signal ON engineering_parameter_revisions(project_id,signal_instance_id)`, { transaction });
    await database.query(`CREATE TRIGGER engineering_parameter_revision_immutable BEFORE UPDATE ON engineering_parameter_revisions
      BEGIN SELECT RAISE(ABORT,'Engineering parameter revision cannot be changed'); END`, { transaction });
  },
};
