import { VersionedMigration } from './types';

export const revisionRequiredTriggers = [
  'project_revision_immutable_update', 'project_revision_immutable_delete', 'project_revision_no_replace',
  'revision_file_immutable_update', 'revision_file_immutable_delete', 'revision_file_sealed',
];

export const projectRevisions: VersionedMigration = {
  version: 21, name: 'project-revisions', revision: 'project-revisions-v1',
  async up({ database, transaction }) {
    await database.query(`CREATE TABLE project_revisions (
      id TEXT NOT NULL PRIMARY KEY,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
      number INTEGER NOT NULL CHECK(number > 0),
      name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 255),
      comment TEXT NOT NULL,
      author_id INTEGER NOT NULL,
      author_name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      request_key TEXT NOT NULL,
      fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
      snapshot_json TEXT NOT NULL,
      snapshot_sha256 TEXT NOT NULL CHECK(length(snapshot_sha256)=64),
      UNIQUE(project_id,number), UNIQUE(project_id,author_id,request_key)
    )`, { transaction });
    await database.query(`CREATE TABLE project_revision_files (
      revision_id TEXT NOT NULL REFERENCES project_revisions(id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED,
      version_id INTEGER NOT NULL,
      document_id INTEGER NOT NULL,
      document_name TEXT NOT NULL,
      version_number INTEGER NOT NULL CHECK(version_number > 0),
      filename TEXT NOT NULL,
      storage_path TEXT NOT NULL UNIQUE,
      file_size INTEGER NOT NULL CHECK(file_size >= 0),
      sha256 TEXT NOT NULL CHECK(length(sha256)=64),
      PRIMARY KEY(revision_id,version_id)
    )`, { transaction });
    // Files are inserted first in the transaction. Inserting the parent seals the manifest.
    const guards = [
      'BEFORE UPDATE ON project_revisions', 'BEFORE DELETE ON project_revisions',
      `BEFORE INSERT ON project_revisions WHEN EXISTS (SELECT 1 FROM project_revisions WHERE id=NEW.id
        OR (project_id=NEW.project_id AND (number=NEW.number OR (author_id=NEW.author_id AND request_key=NEW.request_key))))`,
      'BEFORE UPDATE ON project_revision_files', 'BEFORE DELETE ON project_revision_files',
      'BEFORE INSERT ON project_revision_files WHEN EXISTS (SELECT 1 FROM project_revisions WHERE id=NEW.revision_id)',
    ];
    for (const [i, name] of revisionRequiredTriggers.entries()) {
      await database.query(`CREATE TRIGGER ${name} ${guards[i]} BEGIN SELECT RAISE(ABORT,'project revision is immutable'); END`, { transaction });
    }
  },
};
