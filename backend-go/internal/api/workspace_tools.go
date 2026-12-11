package api

import (
	"bytes"
	"context"
	"encoding/json"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// Use the same optimistic edit, history and validation path as a single card.
// A stale revision anywhere rolls back the complete selection.
func (a *workspace) batch() (any, error) {
	if a.user.Role != "admin" {
		return nil, forbidden()
	}
	var body struct {
		Rows      []struct{ ID, Revision int }
		Reference map[string]json.RawMessage
		Kip, Zra  json.RawMessage
	}
	if a.decode(&body) != nil || len(body.Rows) == 0 || len(body.Rows) > 500 {
		return nil, invalid()
	}
	fields, ok := referenceFields(body.Reference, false)
	if !ok || len(fields) != len(body.Reference) || body.Reference["projectId"] != nil || body.Reference["posDesignation"] != nil ||
		(len(fields) == 0 && body.Kip == nil && body.Zra == nil) {
		return nil, invalid()
	}
	seen := map[int]bool{}
	for _, row := range body.Rows {
		if row.ID <= 0 || row.Revision <= 0 || seen[row.ID] {
			return nil, invalid()
		}
		seen[row.ID] = true
		a.request.SetPathValue("id", strconv.Itoa(row.ID))
		if _, err := a.saveCard(changeDevice{Revision: row.Revision, Reference: body.Reference, Kip: body.Kip, Zra: body.Zra}); err != nil {
			return nil, err
		}
	}
	return record{"updated": len(body.Rows)}, nil
}

// Only accept local reference IDs. Resolve all fields from one project snapshot.
func (a *workspace) questionnaire() (any, error) {
	q := a.request.URL.Query()
	ids := strings.Split(q.Get("ids"), ",")
	if len(ids) > 500 {
		return nil, invalid()
	}
	format := q.Get("format")
	mime, magic := "application/pdf", "%PDF-"
	if format == "docx" {
		mime, magic = "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "PK"
	} else if format != "pdf" {
		return nil, invalid()
	}
	devices := []record{}
	seen := map[int]bool{}
	for _, v := range ids {
		id, e := strconv.Atoi(v)
		if e != nil || id <= 0 || seen[id] {
			return nil, invalid()
		}
		seen[id] = true
		row, e := a.detail(id)
		if e != nil {
			return nil, e
		}
		item := record{}
		for _, k := range []string{"kip", "zra"} {
			if spec, ok := row[k].(record); ok {
				delete(spec, "project_id")
				item[k] = spec
			}
			delete(row, k)
		}
		delete(row, "assignments")
		delete(row, "links")
		item["device"] = row
		devices = append(devices, item)
	}
	workerFormat := format
	if format == "docx" {
		workerFormat = "word"
	}
	payload, e := json.Marshal(record{"devices": devices, "format": workerFormat})
	if e != nil || len(payload) > 2<<20 {
		return nil, invalid()
	}
	ctx, cancel := context.WithTimeout(a.request.Context(), 25*time.Second)
	defer cancel()
	cmd := pdfWorkerCommand(ctx, "python3", filepath.Join(filepath.Dir(a.server.PDFWorker), "questionnaire_export.py"))
	cmd.Stdin = bytes.NewReader(payload)
	data, e := cmd.Output()
	if e != nil || len(data) > 64<<20 || !bytes.HasPrefix(data, []byte(magic)) {
		return nil, internal()
	}
	return download{"Опросный лист." + format, mime, data}, nil
}
