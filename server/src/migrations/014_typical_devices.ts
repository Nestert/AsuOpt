import { QueryTypes } from 'sequelize';
import { VersionedMigration } from './types';

export const typicalDevices: VersionedMigration = {
  version: 14, name: 'typical-devices', revision: 'typical-devices-v1',
  async up({ database, transaction }) {
    const tables = new Set((await database.query<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table'", { type: QueryTypes.SELECT, transaction })).map(row => row.name));
    const statements = [
      'CREATE TABLE device_templates(id INTEGER PRIMARY KEY AUTOINCREMENT,project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,name TEXT NOT NULL,description TEXT,archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN(0,1)),created_by INTEGER,created_at TEXT NOT NULL,updated_at TEXT NOT NULL)',
      'CREATE UNIQUE INDEX idx_device_templates_id_project ON device_templates(id,project_id)',
      'CREATE TABLE device_template_versions(id INTEGER PRIMARY KEY AUTOINCREMENT,project_id INTEGER NOT NULL,template_id INTEGER NOT NULL,version_number INTEGER NOT NULL CHECK(version_number>0),content_json TEXT NOT NULL,change_comment TEXT,created_by INTEGER,created_at TEXT NOT NULL,FOREIGN KEY(template_id,project_id) REFERENCES device_templates(id,project_id) ON DELETE CASCADE,UNIQUE(template_id,version_number))',
      'CREATE UNIQUE INDEX idx_device_template_versions_id_project ON device_template_versions(id,project_id)',
      "CREATE TRIGGER device_template_version_immutable BEFORE UPDATE ON device_template_versions BEGIN SELECT RAISE(ABORT,'Device template versions are immutable'); END",
      'CREATE TABLE device_template_signal_refs(version_id INTEGER NOT NULL REFERENCES device_template_versions(id) ON DELETE CASCADE,signal_id INTEGER NOT NULL REFERENCES signals(id) ON DELETE RESTRICT,PRIMARY KEY(version_id,signal_id))',
      'CREATE TABLE device_template_document_refs(id INTEGER PRIMARY KEY AUTOINCREMENT,project_id INTEGER NOT NULL,version_id INTEGER NOT NULL,document_id INTEGER NOT NULL,document_version_id INTEGER,role TEXT NOT NULL,page INTEGER,FOREIGN KEY(version_id,project_id) REFERENCES device_template_versions(id,project_id) ON DELETE CASCADE'
        +(tables.has('documents')?',FOREIGN KEY(document_id,project_id) REFERENCES documents(id,project_id) ON DELETE RESTRICT':'')
        +(tables.has('document_versions')?',FOREIGN KEY(document_version_id) REFERENCES document_versions(id) ON DELETE RESTRICT':'')+')',
      'CREATE INDEX idx_device_template_document_refs_document ON device_template_document_refs(project_id,document_id)',
      'CREATE TABLE device_template_bindings(project_id INTEGER NOT NULL,device_id INTEGER NOT NULL,version_id INTEGER NOT NULL,applied_json TEXT NOT NULL,document_links_json TEXT NOT NULL,updated_at TEXT NOT NULL,PRIMARY KEY(project_id,device_id),FOREIGN KEY(device_id,project_id) REFERENCES device_references(id,project_id) ON DELETE CASCADE,FOREIGN KEY(version_id,project_id) REFERENCES device_template_versions(id,project_id) ON DELETE RESTRICT)',
      'CREATE TABLE engineering_operation_results(project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,request_key TEXT NOT NULL,kind TEXT NOT NULL,fingerprint TEXT NOT NULL,result_json TEXT NOT NULL,created_by INTEGER,created_at TEXT NOT NULL,PRIMARY KEY(project_id,request_key))',
      'CREATE TABLE project_signal_rule_policies(project_id INTEGER PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,rules_json TEXT NOT NULL,updated_by INTEGER,updated_at TEXT NOT NULL)',
      'CREATE TABLE project_signal_rule_refs(project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,signal_id INTEGER NOT NULL REFERENCES signals(id) ON DELETE RESTRICT,PRIMARY KEY(project_id,signal_id))',
      'CREATE TABLE project_signal_rule_bindings(project_id INTEGER NOT NULL,device_id INTEGER NOT NULL,applied_json TEXT NOT NULL,updated_at TEXT NOT NULL,PRIMARY KEY(project_id,device_id),FOREIGN KEY(device_id,project_id) REFERENCES device_references(id,project_id) ON DELETE CASCADE)',
    ];
    if (tables.has('documents') && tables.has('document_versions')) statements.push("CREATE TRIGGER device_template_document_version_insert BEFORE INSERT ON device_template_document_refs WHEN NEW.document_version_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM document_versions WHERE id=NEW.document_version_id AND document_id=NEW.document_id) BEGIN SELECT RAISE(ABORT,'Template document version belongs to another document'); END");
    for (const sql of statements) await database.query(sql, { transaction });
  },
};
