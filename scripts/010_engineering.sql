-- Only on a newly restored copy. Global uniqueness in older exports prevents project copies.
CREATE TABLE pilot_references (
 id INTEGER PRIMARY KEY AUTOINCREMENT, posDesignation TEXT NOT NULL, deviceType TEXT NOT NULL,
 description TEXT, parentSystem TEXT, systemCode TEXT, plcType TEXT, exVersion TEXT,
 project_id INTEGER NOT NULL REFERENCES projects(id), createdAt DATETIME NOT NULL, updatedAt DATETIME NOT NULL,
 revision INTEGER NOT NULL DEFAULT 1, UNIQUE(project_id,posDesignation), UNIQUE(id,project_id)
);
INSERT INTO pilot_references SELECT *,1 FROM device_references;
DROP TABLE device_references;
ALTER TABLE pilot_references RENAME TO device_references;
CREATE INDEX pilot_system ON device_references(project_id,systemCode);
CREATE INDEX pilot_kips ON kips(deviceReferenceId);
CREATE INDEX pilot_zras ON zras(deviceReferenceId);
CREATE TABLE pilot_workspace (
 id TEXT PRIMARY KEY, schema_version INTEGER NOT NULL, unresolved INTEGER NOT NULL
);
CREATE TABLE project_signals (
 id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id),
 signal_id INTEGER NOT NULL REFERENCES signals(id), UNIQUE(project_id,signal_id)
);
CREATE TABLE assignments (
 project_id INTEGER NOT NULL, reference_id INTEGER NOT NULL, signal_id INTEGER NOT NULL,
 quantity INTEGER NOT NULL CHECK(quantity >= 0),
 PRIMARY KEY(reference_id,signal_id),
 FOREIGN KEY(reference_id,project_id) REFERENCES device_references(id,project_id),
 FOREIGN KEY(project_id,signal_id) REFERENCES project_signals(project_id,signal_id)
);
CREATE TABLE drawing_links (
 project_id INTEGER NOT NULL, reference_id INTEGER NOT NULL,
 version_id INTEGER NOT NULL REFERENCES document_versions(id), page INTEGER NOT NULL CHECK(page > 0),
 PRIMARY KEY(reference_id,version_id,page),
 FOREIGN KEY(reference_id,project_id) REFERENCES device_references(id,project_id)
);
CREATE TABLE device_history (
 id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, reference_id INTEGER NOT NULL,
 actor INTEGER NOT NULL REFERENCES users(id), recorded TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 before_data TEXT NOT NULL, after_data TEXT NOT NULL,
 FOREIGN KEY(reference_id,project_id) REFERENCES device_references(id,project_id)
);
CREATE TABLE issues (
 project_id INTEGER NOT NULL REFERENCES projects(id), number INTEGER NOT NULL,
 actor INTEGER NOT NULL REFERENCES users(id), created TEXT NOT NULL, comment TEXT NOT NULL,
 snapshot TEXT NOT NULL, digest TEXT NOT NULL, archive BLOB NOT NULL,
 PRIMARY KEY(project_id,number)
);
CREATE TRIGGER issues_immutable BEFORE UPDATE ON issues BEGIN SELECT RAISE(ABORT,'immutable'); END;
CREATE TRIGGER issues_retained BEFORE DELETE ON issues BEGIN SELECT RAISE(ABORT,'immutable'); END;
CREATE TABLE pilot_files(version_id INTEGER PRIMARY KEY REFERENCES document_versions(id), sha256 TEXT NOT NULL);
CREATE TABLE signal_requirements (
 project_id INTEGER NOT NULL REFERENCES projects(id), kind TEXT NOT NULL,
 ai INT NOT NULL, ao INT NOT NULL, di INT NOT NULL, do_count INT NOT NULL,
 PRIMARY KEY(project_id,kind)
);
