package api

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
	"unicode"
)

type auditReference struct {
	ID, Revision          int
	Tag, Kind, Value, PLC string
	IsValve, Ambiguous    bool
}
type auditDifference struct {
	Field    string `json:"field"`
	Registry string `json:"registry"`
	PDF      string `json:"pdf"`
}
type auditLink struct {
	ReferenceID int `json:"referenceId"`
	Page        int `json:"page"`
}
type auditRow struct {
	auditLink
	Tag         string            `json:"tag"`
	Status      string            `json:"status"`
	Differences []auditDifference `json:"differences"`
	Linked      bool              `json:"linked"`
	Selectable  bool              `json:"selectable"`
}

// The worker reads a four-column schedule in row order. Match complete cells only.
// A repeated tag on one sheet cannot establish which row describes the device.
var auditTagPattern = regexp.MustCompile(`^[\pL\pN]+(?:[-._/][\pL\pN]+)*$`)

func isAuditTag(cell string) bool {
	return len(cell) <= 255 && auditTagPattern.MatchString(cell) &&
		strings.IndexFunc(cell, unicode.IsDigit) >= 0 && strings.IndexFunc(cell, unicode.IsLetter) >= 0 &&
		!strings.HasPrefix(cell, "PLC-") && !strings.HasPrefix(cell, "ПЛК-")
}

func startsUnknownScheduleRow(cells []string, i int) bool {
	if i+3 >= len(cells) || !isAuditTag(strings.ToUpper(cells[i])) {
		return false
	}
	plc := strings.ToUpper(cells[i+3])
	return strings.HasPrefix(plc, "ПЛК") || strings.HasPrefix(plc, "PLC")
}

func auditRows(pdf extractedPDF, refs []auditReference) []auditRow {
	index := map[string][]auditReference{}
	for _, ref := range refs {
		key := strings.ToUpper(strings.TrimSpace(ref.Tag))
		index[key] = append(index[key], ref)
	}
	rows := []auditRow{}
	for _, page := range pdf.Pages {
		cells := diffLines(normalizeComparison(page.Text))
		seen := map[string]int{}
		for i := 0; i < len(cells); i++ {
			key := strings.ToUpper(cells[i])
			found := index[key]
			if len(found) == 0 && !isAuditTag(key) {
				continue
			}
			if prev, ok := seen[key]; ok {
				rows[prev].Status = "ambiguous"
				rows[prev].Differences = nil
				continue
			}
			seen[key] = len(rows)
			row := auditRow{Tag: cells[i], Status: "unknown"}
			row.Page = page.Page
			end := i + 1
			for end < len(cells) && end <= i+3 {
				if len(index[strings.ToUpper(cells[end])]) > 0 || startsUnknownScheduleRow(cells, end) {
					break
				}
				end++
			}
			switch {
			case len(found) > 1:
				row.Status = "ambiguous"
			case len(found) == 1:
				ref := found[0]
				row.ReferenceID = ref.ID
				switch {
				case ref.Ambiguous:
					row.Status = "ambiguous"
				case end-i != 4:
					row.Status = "incomplete"
				default:
					row.compare(ref, cells[i+1:end])
				}
			}
			rows = append(rows, row)
			if len(found) > 0 || startsUnknownScheduleRow(cells, i) {
				i = end - 1
			}
		}
	}
	return rows
}

func (r *auditRow) compare(ref auditReference, cells []string) {
	field := "Диапазон"
	if ref.IsValve {
		field = "DN"
	}
	r.Status = "match"
	for i, pair := range []struct{ name, value string }{{"Тип", ref.Kind}, {field, ref.Value}, {"ПЛК", ref.PLC}} {
		expected := normalizeComparison(pair.value)
		if expected == "" {
			r.Status = "incomplete"
		} else if expected != cells[i] && r.Status != "incomplete" {
			r.Status = "different"
		}
		if expected != cells[i] {
			r.Differences = append(r.Differences, auditDifference{pair.name, pair.value, cells[i]})
		}
	}
}

type auditReport struct {
	VersionID  int        `json:"versionId"`
	DocumentID int        `json:"documentId"`
	Version    int        `json:"version"`
	Current    bool       `json:"current"`
	Token      string     `json:"token"`
	Rows       []auditRow `json:"rows"`
	Warnings   []string   `json:"warnings"`
}

func (a *workspace) auditReferences() ([]auditReference, error) {
	rows, e := a.QueryContext(a.request.Context(), `SELECT d.id,d.revision,d.posDesignation,d.deviceType,
        coalesce(k.measuringLimits,z.nominalDiameter,''),coalesce(nullif(d.plcType,''),k.plc,z.plc,''),
        z.id IS NOT NULL,k.id IS NOT NULL AND z.id IS NOT NULL`+refsFrom+`
        WHERE d.project_id=? ORDER BY d.id,k.id,z.id`, a.project)
	if e != nil {
		return nil, e
	}
	defer rows.Close()
	var refs []auditReference
	for rows.Next() {
		var ref auditReference
		if e = rows.Scan(&ref.ID, &ref.Revision, &ref.Tag, &ref.Kind, &ref.Value, &ref.PLC, &ref.IsValve, &ref.Ambiguous); e != nil {
			return nil, e
		}
		refs = append(refs, ref)
	}
	return refs, rows.Err()
}

func (a *workspace) pdfAudit() (any, error) { return a.readPdfAudit() }
func (a *workspace) readPdfAudit() (*auditReport, error) {
	id, e := routeID(a.request, "versionId")
	if e != nil {
		return nil, invalid()
	}
	var v version
	e = v.scan(a.QueryRow("SELECT "+versionColumns+` FROM document_versions WHERE id=?
        AND document_id IN (SELECT id FROM documents WHERE project_id=?) AND lower(filename) LIKE '%.pdf'`, id, a.project))
	if e == sql.ErrNoRows {
		return nil, missing("Версия PDF не найдена в проекте")
	}
	if e != nil {
		return nil, e
	}
	var current int
	if e = a.QueryRow("SELECT id FROM document_versions WHERE document_id=? ORDER BY version_number DESC,id DESC LIMIT 1", v.doc).Scan(&current); e != nil {
		return nil, e
	}
	var expected string
	if e = a.QueryRow("SELECT sha256 FROM pilot_files WHERE version_id=?", v.id).Scan(&expected); e != nil {
		return nil, conflict("Нет контрольной суммы версии PDF")
	}
	sum, e := fileDigest(a.server.FixtureRoot, v.storage)
	if e != nil || sum != expected {
		return nil, conflict("Файл PDF недоступен или изменён")
	}
	pdf, e := a.server.extractVersion(a.request.Context(), v)
	if e != nil || pdf.PageCount == 0 || pdf.PageCount != len(pdf.Pages) {
		return nil, bad("PDF_EXTRACTION", "Не удалось прочитать PDF. Проверьте файл и доступность PyMuPDF.")
	}
	refs, e := a.auditReferences()
	if e != nil {
		return nil, e
	}
	report := &auditReport{VersionID: id, DocumentID: v.doc, Version: v.number, Current: current == id, Rows: auditRows(pdf, refs), Warnings: []string{}}
	for _, page := range pdf.Pages {
		if strings.TrimSpace(page.Text) == "" {
			report.Warnings = append(report.Warnings, fmt.Sprintf("Лист %d без текста. Возможен скан. OCR не выполнялся.", page.Page))
		}
	}
	existing, e := a.records("SELECT reference_id,page FROM drawing_links WHERE project_id=? AND version_id=?", a.project, id)
	if e != nil {
		return nil, e
	}
	linked := map[auditLink]bool{}
	for _, l := range existing {
		linked[auditLink{int(l["reference_id"].(int64)), int(l["page"].(int64))}] = true
	}
	for i := range report.Rows {
		row := &report.Rows[i]
		row.Linked = linked[row.auditLink]
		row.Selectable = report.Current && !row.Linked && row.Status == "match"
	}
	snapshot, e := json.Marshal([]any{a.project, sum, refs, report})
	if e != nil {
		return nil, e
	}
	report.Token = digest(snapshot)
	return report, nil
}

// Re-read the source and registry in the write transaction. No field values, revisions,
// or document identifiers supplied by the client are used to update the cards.
func (a *workspace) confirmPdfAudit() (any, error) {
	var body struct {
		Token string      `json:"token"`
		Links []auditLink `json:"links"`
	}
	if a.decode(&body) != nil || body.Token == "" || len(body.Links) == 0 {
		return nil, invalid()
	}
	report, e := a.readPdfAudit()
	if e != nil {
		return nil, e
	}
	if !report.Current || report.Token != body.Token {
		return nil, conflict("Версия или реестр изменились. Повторите сверку актуального PDF.")
	}
	available := map[auditLink]bool{}
	for _, row := range report.Rows {
		if row.Selectable {
			available[row.auditLink] = true
		}
	}
	selected := map[int][]int{}
	for _, link := range body.Links {
		if !available[link] {
			return nil, invalid()
		}
		delete(available, link)
		selected[link.ReferenceID] = append(selected[link.ReferenceID], link.Page)
	}
	for id, pages := range selected {
		old, e := a.detail(id)
		if e != nil {
			return nil, e
		}
		for _, page := range pages {
			if _, e = a.Exec("INSERT INTO drawing_links(project_id,reference_id,version_id,page) VALUES(?,?,?,?)", a.project, id, report.VersionID, page); e != nil {
				return nil, e
			}
		}
		if e = a.update("device_references", record{"revision": old["revision"].(int64) + 1, "updatedAt": nowSQL()}, id); e != nil {
			return nil, e
		}
		row, e := a.detail(id)
		if e != nil {
			return nil, e
		}
		if _, e = a.Exec("INSERT INTO device_history(project_id,reference_id,actor,before_data,after_data) VALUES(?,?,?,?,?)", a.project, id, a.user.ID, encodeJSON(old), encodeJSON(row)); e != nil {
			return nil, e
		}
	}
	return record{"added": len(body.Links)}, nil
}
