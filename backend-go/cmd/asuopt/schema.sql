-- Fresh workspace, schema 012. No historical Node assignment tables or seed data.
CREATE TABLE `users` (`id` INTEGER PRIMARY KEY AUTOINCREMENT,
 `username` VARCHAR(50) NOT NULL UNIQUE,
 `email` VARCHAR(100) NOT NULL UNIQUE,
 `password` VARCHAR(255) NOT NULL,
 `role` VARCHAR(20) NOT NULL DEFAULT 'user',
 `is_active` TINYINT(1) NOT NULL DEFAULT 1,
 `created_at` DATETIME NOT NULL,
 `updated_at` DATETIME NOT NULL);
CREATE TABLE `projects` (`id` INTEGER PRIMARY KEY AUTOINCREMENT,
 `name` VARCHAR(255) NOT NULL,
 `description` TEXT,
 `code` VARCHAR(50) NOT NULL UNIQUE,
 `status` VARCHAR(20) NOT NULL DEFAULT 'active',
 `created_by` INTEGER REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
 `settings` TEXT,
 `created_at` DATETIME NOT NULL,
 `updated_at` DATETIME NOT NULL);
CREATE TABLE `kips` (`project_id` INTEGER NOT NULL REFERENCES `projects` (`id`) ON DELETE RESTRICT,
 `id` INTEGER PRIMARY KEY AUTOINCREMENT,
 `deviceReferenceId` INTEGER NOT NULL REFERENCES `device_references` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
 `section` VARCHAR(255),
 `unitArea` VARCHAR(255),
 `manufacturer` VARCHAR(255),
 `article` VARCHAR(255),
 `measureUnit` VARCHAR(255),
 `scale` VARCHAR(255),
 `note` TEXT,
 `docLink` VARCHAR(255),
 `responsibilityZone` VARCHAR(255),
 `connectionScheme` VARCHAR(255),
 `power` VARCHAR(255),
 `plc` VARCHAR(255),
 `exVersion` VARCHAR(255),
 `environmentCharacteristics` TEXT,
 `signalPurpose` VARCHAR(255),
 `controlPoints` INTEGER,
 `completeness` VARCHAR(255),
 `measuringLimits` VARCHAR(255),
 `createdAt` DATETIME NOT NULL,
 `updatedAt` DATETIME NOT NULL);
CREATE TABLE `zras` (`project_id` INTEGER NOT NULL REFERENCES `projects` (`id`) ON DELETE RESTRICT,
 `id` INTEGER PRIMARY KEY AUTOINCREMENT,
 `deviceReferenceId` INTEGER NOT NULL REFERENCES `device_references` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
 `unitArea` VARCHAR(255),
 `designType` VARCHAR(255),
 `valveType` VARCHAR(255),
 `actuatorType` VARCHAR(255),
 `pipePosition` VARCHAR(255),
 `nominalDiameter` VARCHAR(255),
 `pressureRating` VARCHAR(255),
 `pipeMaterial` VARCHAR(255),
 `medium` VARCHAR(255),
 `positionSensor` VARCHAR(255),
 `solenoidType` VARCHAR(255),
 `emergencyPosition` VARCHAR(255),
 `controlPanel` VARCHAR(255),
 `airConsumption` VARCHAR(255),
 `connectionSize` VARCHAR(255),
 `fittingsCount` INTEGER,
 `tubeDiameter` VARCHAR(255),
 `limitSwitchType` VARCHAR(255),
 `positionerType` VARCHAR(255),
 `deviceDescription` TEXT,
 `category` VARCHAR(255),
 `plc` VARCHAR(255),
 `exVersion` VARCHAR(255),
 `operation` VARCHAR(255),
 `note` TEXT,
 `createdAt` DATETIME NOT NULL,
 `updatedAt` DATETIME NOT NULL);
CREATE TABLE `signals` (`project_id` INTEGER NOT NULL REFERENCES `projects` (`id`) ON DELETE RESTRICT,
 `id` INTEGER PRIMARY KEY AUTOINCREMENT,
 `name` VARCHAR(255) NOT NULL,
 `type` VARCHAR(255) NOT NULL,
 `description` TEXT,
 `totalCount` INTEGER NOT NULL DEFAULT 0,
 `category` VARCHAR(255),
 `connectionType` VARCHAR(255),
 `voltage` VARCHAR(255),
 `createdAt` DATETIME NOT NULL,
 `updatedAt` DATETIME NOT NULL);
CREATE TABLE `documents` (`id` INTEGER PRIMARY KEY AUTOINCREMENT,
 `project_id` INTEGER NOT NULL REFERENCES `projects` (`id`) ON DELETE NO ACTION ON UPDATE CASCADE,
 `name` VARCHAR(255) NOT NULL,
 `description` TEXT,
 `created_by` INTEGER REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
 `created_at` DATETIME NOT NULL,
 `updated_at` DATETIME NOT NULL);
CREATE TABLE `document_versions` (`id` INTEGER PRIMARY KEY AUTOINCREMENT,
 `document_id` INTEGER NOT NULL REFERENCES `documents` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
 `version_number` INTEGER NOT NULL,
 `filename` VARCHAR(255) NOT NULL,
 `storage_path` VARCHAR(500) NOT NULL,
 `mime_type` VARCHAR(100),
 `file_size` INTEGER,
 `change_comment` TEXT,
 `uploaded_by` INTEGER REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
 `created_at` DATETIME NOT NULL);
CREATE TABLE `document_comparisons` (`id` INTEGER PRIMARY KEY AUTOINCREMENT,
 `document_id` INTEGER NOT NULL REFERENCES `documents` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
 `base_version_id` INTEGER NOT NULL REFERENCES `document_versions` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
 `target_version_id` INTEGER NOT NULL REFERENCES `document_versions` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
 `status` VARCHAR(20) NOT NULL DEFAULT 'PENDING',
 `report_text` TEXT,
 `report_json` TEXT,
 `warnings` TEXT,
 `artifacts_path` VARCHAR(500),
 `started_at` DATETIME,
 `finished_at` DATETIME,
 `created_at` DATETIME NOT NULL);
CREATE TABLE `document_reviews` (`version_id` INTEGER PRIMARY KEY REFERENCES `document_versions` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
 `revision_label` VARCHAR(50) NOT NULL,
 `due_date` DATE,
 `executor_ids` JSON NOT NULL,
 `reviewer_ids` JSON NOT NULL,
 `decisions` JSON NOT NULL DEFAULT '[]',
 `status` VARCHAR(20) NOT NULL DEFAULT 'draft',
 `created_at` DATETIME NOT NULL,
 `updated_at` DATETIME NOT NULL);
CREATE TABLE `document_review_timings` (`version_id` INTEGER PRIMARY KEY REFERENCES `document_versions` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
 `started_at` DATETIME NOT NULL);
CREATE TABLE `document_annotations` (`id` INTEGER PRIMARY KEY AUTOINCREMENT,
 `version_id` INTEGER NOT NULL REFERENCES `document_versions` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
 `page` INTEGER NOT NULL,
 `shape` VARCHAR(15) NOT NULL,
 `points` JSON NOT NULL,
 `comment` TEXT NOT NULL,
 `author_id` INTEGER NOT NULL REFERENCES `users` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
 `created_at` DATETIME NOT NULL);
CREATE TABLE `document_remarks` (`annotation_id` INTEGER PRIMARY KEY REFERENCES `document_annotations` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
 `assignee_id` INTEGER NOT NULL REFERENCES `users` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
 `status` VARCHAR(25) NOT NULL DEFAULT 'open',
 `correction_version_id` INTEGER REFERENCES `document_versions` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
 `correction_page` INTEGER,
 `correction_comment` TEXT,
 `history` JSON NOT NULL DEFAULT '[]',
 `created_at` DATETIME NOT NULL,
 `updated_at` DATETIME NOT NULL);
CREATE INDEX `idx_documents_project_created` ON `documents` (`project_id`,
 `created_at`,
 `id`);
CREATE INDEX `idx_documents_project_name` ON `documents` (`project_id`,
 `name`,
 `id`);
CREATE INDEX `idx_document_versions_latest` ON `document_versions` (`document_id`,
 `version_number`,
 `id`);
CREATE INDEX `document_annotations_version_id_page` ON `document_annotations` (`version_id`,
 `page`);
CREATE INDEX idx_documents_project_id ON documents(project_id);
CREATE INDEX idx_document_versions_document_id ON document_versions(document_id);
CREATE TABLE "device_references" (
 id INTEGER PRIMARY KEY AUTOINCREMENT, posDesignation TEXT NOT NULL, deviceType TEXT NOT NULL,
 description TEXT, parentSystem TEXT, systemCode TEXT, plcType TEXT, exVersion TEXT,
 project_id INTEGER NOT NULL REFERENCES projects(id), createdAt DATETIME NOT NULL, updatedAt DATETIME NOT NULL,
 revision INTEGER NOT NULL DEFAULT 1, UNIQUE(project_id,posDesignation), UNIQUE(id,project_id)
);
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
CREATE TABLE signal_loops (
 project_id INTEGER NOT NULL,
 reference_id INTEGER NOT NULL,
 signal_id INTEGER NOT NULL,
 ordinal INTEGER NOT NULL CHECK(ordinal > 0),
 nature TEXT NOT NULL DEFAULT '',
 tag TEXT NOT NULL DEFAULT '',
 cabinet TEXT NOT NULL DEFAULT '',
 plc TEXT NOT NULL DEFAULT '',
 station TEXT NOT NULL DEFAULT '',
 module TEXT NOT NULL DEFAULT '',
 slot TEXT NOT NULL DEFAULT '',
 channel TEXT NOT NULL DEFAULT '',
 address TEXT NOT NULL DEFAULT '',
 interface TEXT NOT NULL DEFAULT '',
 cable TEXT NOT NULL DEFAULT '',
 core TEXT NOT NULL DEFAULT '',
 terminal TEXT NOT NULL DEFAULT '',
 variable TEXT NOT NULL DEFAULT '',
 dataType TEXT NOT NULL DEFAULT '',
 scada TEXT NOT NULL DEFAULT '',
 note TEXT NOT NULL DEFAULT '',
 PRIMARY KEY(reference_id,signal_id,ordinal),
 FOREIGN KEY(reference_id,project_id) REFERENCES device_references(id,project_id),
 FOREIGN KEY(reference_id,signal_id) REFERENCES assignments(reference_id,signal_id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX loop_project ON signal_loops(project_id,reference_id,signal_id,ordinal);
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
