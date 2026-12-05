CREATE TABLE IF NOT EXISTS document_annotations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  version_id INTEGER NOT NULL REFERENCES document_versions(id) ON DELETE CASCADE,
  page INTEGER NOT NULL CHECK (page > 0),
  shape VARCHAR(15) NOT NULL CHECK (shape IN ('rectangle','stroke')),
  points JSON NOT NULL,
  comment TEXT NOT NULL,
  author_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at DATETIME NOT NULL
);
CREATE INDEX IF NOT EXISTS document_annotations_version_id_page ON document_annotations(version_id,page);
