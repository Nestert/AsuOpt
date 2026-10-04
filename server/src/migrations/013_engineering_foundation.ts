import { QueryTypes } from 'sequelize';
import { VersionedMigration } from './types';

export const engineeringFoundation: VersionedMigration = {
  version: 13, name: 'engineering-foundation', revision: 'engineering-foundation-v1',
  async up({ database, transaction }) {
    const tables = new Set((await database.query<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table'", { type: QueryTypes.SELECT, transaction })).map(row => row.name));
    if (tables.has('documents')) await database.query('CREATE UNIQUE INDEX idx_documents_id_project ON documents(id,project_id)', { transaction });
    const statements = [
      `CREATE TABLE device_document_links(
        id INTEGER PRIMARY KEY AUTOINCREMENT,project_id INTEGER NOT NULL,
        device_id INTEGER NOT NULL,document_id INTEGER NOT NULL,version_id INTEGER,
        role TEXT NOT NULL,page INTEGER CHECK(page IS NULL OR page>0),
        created_by INTEGER,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,
        FOREIGN KEY(device_id,project_id) REFERENCES device_references(id,project_id) ON DELETE CASCADE
        ${tables.has('documents') ? ',FOREIGN KEY(document_id,project_id) REFERENCES documents(id,project_id) ON DELETE CASCADE' : ''}
        ${tables.has('document_versions') ? ',FOREIGN KEY(version_id) REFERENCES document_versions(id) ON DELETE RESTRICT' : ''})`,
      'CREATE UNIQUE INDEX idx_device_document_links_identity ON device_document_links(project_id,device_id,document_id,COALESCE(version_id,0),role,COALESCE(page,0))',
      'CREATE INDEX idx_device_document_links_device ON device_document_links(project_id,device_id)',
      `CREATE TABLE device_audit_events(
        id INTEGER PRIMARY KEY AUTOINCREMENT,operation_id TEXT NOT NULL,project_id INTEGER NOT NULL,
        device_id INTEGER NOT NULL,actor_id INTEGER,request_id TEXT,source TEXT NOT NULL,
        action TEXT NOT NULL,before_json TEXT,after_json TEXT,created_at TEXT NOT NULL)`,
      'CREATE INDEX idx_device_audit_history ON device_audit_events(project_id,device_id,id)',
      'CREATE INDEX idx_device_audit_operation ON device_audit_events(project_id,operation_id)',
      `CREATE TABLE project_quality_policies(
        project_id INTEGER PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
        rules_json TEXT NOT NULL,updated_by INTEGER,updated_at TEXT NOT NULL)`,
      `CREATE TABLE project_quality_exclusions(
        project_id INTEGER NOT NULL,device_id INTEGER NOT NULL,rule_id TEXT NOT NULL,
        reason TEXT NOT NULL,created_by INTEGER,created_at TEXT NOT NULL,
        PRIMARY KEY(project_id,device_id,rule_id),
        FOREIGN KEY(device_id,project_id) REFERENCES device_references(id,project_id) ON DELETE CASCADE)`,
      `CREATE TABLE project_quality_runs(
        id TEXT PRIMARY KEY,project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        fingerprint TEXT NOT NULL,report_json TEXT NOT NULL,created_by INTEGER,created_at TEXT NOT NULL)`,
      'CREATE INDEX idx_project_quality_runs ON project_quality_runs(project_id,created_at)',
      'CREATE INDEX idx_device_references_project_cabinet ON device_references(project_id,cabinetName)',
      'CREATE INDEX idx_device_references_project_line ON device_references(project_id,lineNumber)',
    ];
    if (tables.has('documents') && tables.has('document_versions')) for (const event of ['INSERT', 'UPDATE']) statements.push(`CREATE TRIGGER device_document_version_${event.toLowerCase()} BEFORE ${event} ON device_document_links WHEN NEW.version_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM document_versions WHERE id=NEW.version_id AND document_id=NEW.document_id) BEGIN SELECT RAISE(ABORT,'Document version does not belong to document'); END`);
    for (const sql of statements) await database.query(sql, { transaction });
  },
};
