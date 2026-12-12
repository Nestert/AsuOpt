package api

import (
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
)

// Copy values into a new identity and replace every project-owned foreign key.
func (a *workspace) cloneRow(table string, row, replace record) (int64, error) {
	delete(row, "id")
	for key, value := range replace {
		row[key] = value
	}
	return insertReferenceFields(a.Tx, a.request, table, row)
}
func (a *workspace) copyProject() (any, error) {
	if a.user.Role != "admin" {
		return nil, forbidden()
	}
	var body struct {
		Name string
		Code string
	}
	if a.decode(&body) != nil {
		return nil, invalid()
	}
	name, code := strings.TrimSpace(body.Name), strings.ToUpper(strings.TrimSpace(body.Code))
	if name == "" || code == "" || len([]rune(code)) > 50 || len([]rune(name)) > 255 {
		return nil, invalid()
	}
	res, e := a.Exec(`INSERT INTO projects(name,code,description,settings,status,created_by,created_at,updated_at)
 SELECT ?,?,description,settings,'active',?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP FROM projects WHERE id=?`, name, code, a.user.ID, a.project)
	if e != nil {
		return nil, e
	}
	target, e := res.LastInsertId()
	if e != nil {
		return nil, e
	}
	if _, e = a.Exec("INSERT INTO signal_requirements SELECT ?,kind,ai,ao,di,do_count FROM signal_requirements WHERE project_id=?", target, a.project); e != nil {
		return nil, e
	}
	signals, e := a.records("SELECT s.* FROM signals s JOIN project_signals p ON p.signal_id=s.id WHERE p.project_id=?", a.project)
	if e != nil {
		return nil, e
	}
	signalMap := map[any]int64{}
	for _, row := range signals {
		id := row["id"]
		if _, ok := row["project_id"]; ok {
			row["project_id"] = target
		}
		n, e := a.cloneRow("signals", row, nil)
		if e != nil {
			return nil, e
		}
		signalMap[id] = n
		if _, e = a.Exec("INSERT INTO project_signals(project_id,signal_id) VALUES(?,?)", target, n); e != nil {
			return nil, e
		}
	}
	refs, e := a.records("SELECT * FROM device_references WHERE project_id=?", a.project)
	if e != nil {
		return nil, e
	}
	refMap := map[any]int64{}
	for _, row := range refs {
		id := row["id"]
		n, e := a.cloneRow("device_references", row, record{"project_id": target, "revision": 1})
		if e != nil {
			return nil, e
		}
		refMap[id] = n
	}
	for _, table := range []string{"kips", "zras", "assignments"} {
		rows, e := a.records("SELECT * FROM "+table+" WHERE project_id=?", a.project)
		if e != nil {
			return nil, e
		}
		for _, row := range rows {
			row["project_id"] = target
			if table == "assignments" {
				row["reference_id"] = refMap[row["reference_id"]]
				row["signal_id"] = signalMap[row["signal_id"]]
			} else {
				row["deviceReferenceId"] = refMap[row["deviceReferenceId"]]
			}
			if _, e = a.cloneRow(table, row, nil); e != nil {
				return nil, e
			}
		}
	}
	if e := a.copyLoops(target, refMap, signalMap); e != nil {
		return nil, e
	}
	if _, e = a.Exec(`INSERT INTO workbook_sources SELECT ?,profile,filename,checksum,original,model
 FROM workbook_sources WHERE project_id=?`, target, a.project); e != nil {
		return nil, e
	}
	for _, binding := range []struct {
		table, key, id string
		ids            map[any]int64
	}{
		{"workbook_refs", "tag", "reference_id", refMap}, {"workbook_signals", "key", "signal_id", signalMap},
	} {
		rows, err := a.records("SELECT * FROM "+binding.table+" WHERE project_id=?", a.project)
		if err != nil {
			return nil, err
		}
		for _, row := range rows {
			if _, err = a.Exec("INSERT INTO "+binding.table+" VALUES(?,?,?)", target, row[binding.key], binding.ids[row[binding.id]]); err != nil {
				return nil, err
			}
		}
	}
	docs, e := a.records("SELECT * FROM documents WHERE project_id=?", a.project)
	if e != nil {
		return nil, e
	}
	versions := map[any]int64{}
	for _, doc := range docs {
		old := doc["id"]
		docID, e := a.cloneRow("documents", doc, record{"project_id": target, "created_by": a.user.ID})
		if e != nil {
			return nil, e
		}
		dir := filepath.Join(a.server.FixtureRoot, "uploads", "documents", fmt.Sprint(docID))
		if e = os.Mkdir(dir, 0700); e != nil {
			return nil, e
		}
		a.cleanup = append(a.cleanup, dir)
		rows, e := a.records("SELECT * FROM document_versions WHERE document_id=? ORDER BY version_number", old)
		if e != nil {
			return nil, e
		}
		for _, v := range rows {
			oldVid := v["id"]
			storage := filepath.Join("uploads", "documents", fmt.Sprint(docID), fmt.Sprintf("v%v_%v.dat", v["version_number"], oldVid))
			var sum string
			if e = a.QueryRow("SELECT sha256 FROM pilot_files WHERE version_id=?", oldVid).Scan(&sum); e != nil {
				return nil, e
			}
			if e = copyVersion(a.server.FixtureRoot, v["storage_path"].(string), storage, sum); e != nil {
				return nil, e
			}
			vid, e := a.cloneRow("document_versions", v, record{"document_id": docID, "storage_path": storage})
			if e != nil {
				return nil, e
			}
			versions[oldVid] = vid
			if _, e = a.Exec("INSERT INTO pilot_files VALUES(?,?)", vid, sum); e != nil {
				return nil, e
			}
		}
	}
	// Remap correction targets only after all versions have new IDs.
	for old, vid := range versions {
		for _, table := range []string{"document_reviews", "document_review_timings", "document_annotations"} {
			rows, e := a.records("SELECT * FROM "+table+" WHERE version_id=?", old)
			if e != nil {
				return nil, e
			}
			for _, row := range rows {
				prev := row["id"]
				n, e := a.cloneRow(table, row, record{"version_id": vid})
				if e != nil {
					return nil, e
				}
				if table != "document_annotations" {
					continue
				}
				remarks, e := a.records("SELECT * FROM document_remarks WHERE annotation_id=?", prev)
				if e != nil {
					return nil, e
				}
				for _, remark := range remarks {
					if oldID := remark["correction_version_id"]; oldID != nil {
						remark["correction_version_id"] = versions[oldID]
					}
					if _, e = a.cloneRow("document_remarks", remark, record{"annotation_id": n}); e != nil {
						return nil, e
					}
				}
			}
		}
	}
	links, e := a.records("SELECT * FROM drawing_links WHERE project_id=?", a.project)
	if e != nil {
		return nil, e
	}
	for _, row := range links {
		_, e = a.Exec("INSERT INTO drawing_links VALUES(?,?,?,?)", target, refMap[row["reference_id"]], versions[row["version_id"]], row["page"])
		if e != nil {
			return nil, e
		}
	}
	return record{"id": target, "name": name, "code": code}, nil
}
func copyVersion(root, old, path, sum string) error {
	src, e := versionFile(root, old)
	if e != nil {
		return e
	}
	defer src.Close()
	dst, e := os.OpenFile(filepath.Join(root, path), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if e != nil {
		return e
	}
	_, err := io.Copy(dst, src)
	e = dst.Close()
	if err != nil {
		return err
	}
	if e != nil {
		return e
	}
	if actual, e := fileDigest(root, path); e != nil || actual != sum {
		return conflict("Контрольная сумма копии не совпала")
	}
	return nil
}
