package api

import (
	"crypto/sha256"
	"database/sql"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
)

// Use a bounded root even for paths read from an imported database.
func versionFile(base, path string) (*os.File, error) {
	f := filepath.Join(base, path)
	root := filepath.Join(base, "uploads", "documents")
	real, e := filepath.EvalSymlinks(f)
	if e != nil || real != f || !inside(root, f) {
		return nil, fmt.Errorf("invalid document path")
	}
	return os.Open(f)
}
func fileDigest(root, path string) (string, error) {
	f, e := versionFile(root, path)
	if e != nil {
		return "", e
	}
	defer f.Close()
	h := sha256.New()
	if _, e = io.Copy(h, f); e != nil {
		return "", e
	}
	return fmt.Sprintf("%x", h.Sum(nil)), nil
}
func CheckFiles(db *sql.DB, root string) error {
	rows, e := db.Query("SELECT v.id,v.storage_path,COALESCE(f.sha256,'') FROM document_versions v LEFT JOIN pilot_files f ON f.version_id=v.id")
	if e != nil {
		return e
	}
	defer rows.Close()
	for rows.Next() {
		var id int
		var path, expected string
		if e = rows.Scan(&id, &path, &expected); e != nil {
			return e
		}
		if sum, e := fileDigest(root, path); e != nil || sum != expected {
			return fmt.Errorf("file verification failed for version %d", id)
		}
	}
	return rows.Err()
}
func (s Server) pilotAllowed(w http.ResponseWriter, r *http.Request) bool {
	p := r.URL.Path
	if p == "/api/auth/login" || p == "/api/auth/logout" || p == "/api/auth/me" || p == "/api/pilot" {
		return true
	}
	read := r.Method == "GET" || r.Method == "HEAD"
	if strings.HasPrefix(p, "/api/v2/projects/") && (read || s.Edit) {
		return true
	}
	if read && (p == "/api/projects" || strings.HasPrefix(p, "/api/projects/") || strings.HasPrefix(p, "/api/documents/") || p == "/api/documents") {
		return true
	}
	if s.Edit && (r.Method == "PUT" || r.Method == "POST") {
		if p == "/api/documents" {
			return true
		}
		if strings.HasPrefix(p, "/api/documents/") {
			id := strings.Split(p, "/")[3]
			var status string
			if s.DB.QueryRowContext(r.Context(), "SELECT p.status FROM documents d JOIN projects p ON p.id=d.project_id WHERE d.id=?", id).Scan(&status) == nil && status == "active" {
				return true
			}
		}
	}
	writeError(w, &requestError{403, "PILOT_RESTRICTED", "Операция недоступна в этом режиме или проекте"})
	return false
}
