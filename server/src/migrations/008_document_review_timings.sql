-- Do not backfill review start times from mutable updated_at values.
CREATE TABLE IF NOT EXISTS document_review_timings (
  version_id INTEGER PRIMARY KEY REFERENCES document_versions(id) ON DELETE CASCADE,
  started_at DATETIME NOT NULL
);
