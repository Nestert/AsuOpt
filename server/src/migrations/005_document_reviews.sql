-- Apply after documents and document_versions exist. Additive; preserves previous data.
CREATE TABLE IF NOT EXISTS document_reviews (
  version_id INTEGER PRIMARY KEY REFERENCES document_versions(id) ON DELETE CASCADE,
  revision_label VARCHAR(50) NOT NULL,
  due_date DATE,
  executor_ids JSON NOT NULL,
  reviewer_ids JSON NOT NULL,
  decisions JSON NOT NULL DEFAULT '[]',
  status VARCHAR(20) NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','in_review','returned','approved')),
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL
);
