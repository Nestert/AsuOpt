CREATE TABLE IF NOT EXISTS document_remarks (
  annotation_id INTEGER PRIMARY KEY REFERENCES document_annotations(id) ON DELETE CASCADE,
  assignee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  status VARCHAR(25) NOT NULL DEFAULT 'open' CHECK (status IN ('open','awaiting_verification','closed')),
  correction_version_id INTEGER REFERENCES document_versions(id) ON DELETE RESTRICT,
  correction_page INTEGER CHECK (correction_page > 0),
  correction_comment TEXT,
  history JSON NOT NULL DEFAULT '[]',
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL
);
