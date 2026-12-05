CREATE INDEX IF NOT EXISTS idx_documents_project_created ON documents(project_id,created_at,id);
CREATE INDEX IF NOT EXISTS idx_documents_project_name ON documents(project_id,name,id);
CREATE INDEX IF NOT EXISTS idx_document_versions_latest ON document_versions(document_id,version_number,id);
