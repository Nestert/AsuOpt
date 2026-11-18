import type { VersionedMigration } from './types';

export const projectCollaboration: VersionedMigration = {
  version: 26, name: 'project-collaboration', revision: 'project-collaboration-v1',
  async up({ database, transaction }) {
    await database.query(`CREATE TABLE project_tasks (
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      id TEXT NOT NULL,
      title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 255),
      details TEXT,
      assignee_id INTEGER NOT NULL REFERENCES users(id),
      due_date TEXT NOT NULL CHECK(length(due_date)=10),
      status TEXT NOT NULL CHECK(status IN ('open','in_progress','done')),
      completed_at TEXT,
      created_by INTEGER NOT NULL REFERENCES users(id),
      updated_by INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      request_hash TEXT NOT NULL CHECK(length(request_hash)=64),
      PRIMARY KEY(project_id,id),
      CHECK ((status='done')=(completed_at IS NOT NULL))
    )`, { transaction });
    await database.query('CREATE INDEX idx_project_tasks_due ON project_tasks(project_id,status,due_date,id)', { transaction });
    await database.query('CREATE INDEX idx_project_tasks_assignee ON project_tasks(project_id,assignee_id)', { transaction });

    await database.query(`CREATE TABLE project_remarks (
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      id TEXT NOT NULL,
      target_kind TEXT NOT NULL CHECK(target_kind IN ('device','document')),
      target_id INTEGER NOT NULL CHECK(target_id>0),
      target_label TEXT NOT NULL,
      device_id INTEGER REFERENCES device_references(id) ON DELETE SET NULL,
      document_id INTEGER REFERENCES documents(id) ON DELETE SET NULL,
      text TEXT NOT NULL CHECK(length(trim(text)) BETWEEN 1 AND 10000),
      status TEXT NOT NULL CHECK(status IN ('open','resolved')),
      resolved_at TEXT,
      created_by INTEGER NOT NULL REFERENCES users(id),
      updated_by INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      request_hash TEXT NOT NULL CHECK(length(request_hash)=64),
      PRIMARY KEY(project_id,id),
      CHECK ((status='resolved')=(resolved_at IS NOT NULL)),
      CHECK ((target_kind='device' AND document_id IS NULL AND (device_id IS NULL OR device_id=target_id)) OR
        (target_kind='document' AND device_id IS NULL AND (document_id IS NULL OR document_id=target_id)))
    )`, { transaction });
    await database.query('CREATE INDEX idx_project_remarks_target ON project_remarks(project_id,target_kind,target_id,created_at,id)', { transaction });
    await database.query(`CREATE TRIGGER project_remarks_target_insert BEFORE INSERT ON project_remarks
      WHEN (NEW.target_kind='device' AND (NEW.device_id IS NULL OR NOT EXISTS (
        SELECT 1 FROM device_references WHERE id=NEW.device_id AND project_id=NEW.project_id))) OR
        (NEW.target_kind='document' AND (NEW.document_id IS NULL OR NOT EXISTS (
        SELECT 1 FROM documents WHERE id=NEW.document_id AND project_id=NEW.project_id)))
      BEGIN SELECT RAISE(ABORT, 'Project remark target must belong to the project'); END`, { transaction });
    await database.query(`CREATE TRIGGER project_remarks_target_immutable BEFORE UPDATE ON project_remarks
      WHEN NEW.project_id IS NOT OLD.project_id OR NEW.target_kind IS NOT OLD.target_kind OR NEW.target_id IS NOT OLD.target_id
        OR NEW.target_label IS NOT OLD.target_label OR (NEW.device_id IS NOT NULL AND NEW.device_id IS NOT OLD.device_id)
        OR (NEW.document_id IS NOT NULL AND NEW.document_id IS NOT OLD.document_id)
      BEGIN SELECT RAISE(ABORT, 'Project remark target cannot change'); END`, { transaction });
  },
};
