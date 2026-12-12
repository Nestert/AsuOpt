-- 012. The original workbook is retained once per project/profile for round-trip export.
CREATE TABLE workbook_sources (
 project_id INTEGER NOT NULL REFERENCES projects(id), profile TEXT NOT NULL,
 filename TEXT NOT NULL, checksum TEXT NOT NULL, original BLOB NOT NULL,
 model TEXT NOT NULL, PRIMARY KEY(project_id,profile)
);
CREATE TABLE workbook_refs (
 project_id INTEGER NOT NULL, tag TEXT NOT NULL, reference_id INTEGER NOT NULL,
 PRIMARY KEY(project_id,tag), UNIQUE(project_id,reference_id),
 FOREIGN KEY(reference_id,project_id) REFERENCES device_references(id,project_id)
);
CREATE TABLE workbook_signals (
 project_id INTEGER NOT NULL, key TEXT NOT NULL, signal_id INTEGER NOT NULL,
 PRIMARY KEY(project_id,key), UNIQUE(project_id,signal_id),
 FOREIGN KEY(project_id,signal_id) REFERENCES project_signals(project_id,signal_id) ON DELETE CASCADE
);
CREATE TABLE workbook_revisions (
 id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id),
 actor INTEGER NOT NULL REFERENCES users(id), recorded TEXT NOT NULL, summary TEXT NOT NULL
);
CREATE INDEX workbook_revision_project ON workbook_revisions(project_id,id);
