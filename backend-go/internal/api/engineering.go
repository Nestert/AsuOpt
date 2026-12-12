package api

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"strconv"
	"strings"

	"github.com/Nestert/AsuOpt/backend-go/internal/auth"
)

type record = map[string]any
type download struct {
	name, mime string
	data       []byte
}
type workspace struct {
	*sql.Tx
	server  Server
	project int
	user    auth.User
	request *http.Request
	cleanup []string
}

func (e *requestError) Error() string { return e.Message }
func conflict(message string) error   { return &requestError{409, "CONFLICT", message} }
func invalid() error {
	return bad("VALIDATION_ERROR", "Проверьте параметры и принадлежность данных проекту")
}
func forbidden() *requestError {
	return &requestError{403, "FORBIDDEN", "Недостаточно прав или проект доступен только для чтения"}
}

type operation func(*workspace) (any, error)

func (s Server) endpoint(handle operation) func(http.ResponseWriter, *http.Request, auth.User) {
	return func(w http.ResponseWriter, r *http.Request, u auth.User) {
		p, e := routeID(r, "project")
		if e != nil {
			projectValidation(w)
			return
		}
		tx, e := s.DB.BeginTx(r.Context(), nil)
		if e != nil {
			writeError(w, internal())
			return
		}
		a := workspace{Tx: tx, server: s, project: p, user: u, request: r}
		defer func() {
			tx.Rollback()
			for _, dir := range a.cleanup {
				_ = os.RemoveAll(dir)
			}
		}()
		var status string
		e = tx.QueryRow("SELECT status FROM projects WHERE id=? AND status IN ('active','archived')", p).Scan(&status)
		if errors.Is(e, sql.ErrNoRows) {
			writeError(w, missing("Проект не найден"))
			return
		}
		if e != nil {
			writeError(w, internal())
			return
		}
		if r.Method != "GET" && r.Method != "HEAD" && (!s.Edit || status != "active") {
			writeError(w, forbidden())
			return
		}
		data, e := handle(&a)
		if e == nil {
			e = tx.Commit()
		}
		if e != nil {
			var re *requestError
			switch {
			case errors.As(e, &re):
				writeError(w, re)
			case isUnique(e):
				writeError(w, &requestError{409, "DUPLICATE", "Такое обозначение или код уже используется"})
			default:
				writeError(w, internal())
			}
			return
		}
		a.cleanup = nil
		if d, ok := data.(download); ok {
			w.Header().Set("Content-Type", d.mime)
			w.Header().Set("Content-Disposition", attachmentFilename(d.name))
			w.Header().Set("Content-Length", strconv.Itoa(len(d.data)))
			_, _ = w.Write(d.data)
			return
		}
		writeJSON(w, 200, data)
	}
}
func (a *workspace) decode(v any) error {
	d := json.NewDecoder(io.LimitReader(a.request.Body, 2<<20))
	d.DisallowUnknownFields()
	if d.Decode(v) != nil || d.Decode(new(any)) != io.EOF {
		return invalid()
	}
	return nil
}
func (a *workspace) records(q string, args ...any) ([]record, error) {
	rows, e := a.QueryContext(a.request.Context(), q, args...)
	if e != nil {
		return nil, e
	}
	defer rows.Close()
	names, e := rows.Columns()
	if e != nil {
		return nil, e
	}
	result := []record{}
	for rows.Next() {
		values := make([]any, len(names))
		ptr := make([]any, len(names))
		for i := range values {
			ptr[i] = &values[i]
		}
		if e = rows.Scan(ptr...); e != nil {
			return nil, e
		}
		row := record{}
		for i, k := range names {
			row[k] = values[i]
		}
		result = append(result, row)
	}
	return result, rows.Err()
}
func (a *workspace) one(q string, args ...any) (record, error) {
	rows, e := a.records(q, args...)
	if e != nil {
		return nil, e
	}
	if len(rows) == 0 {
		return nil, missing("Запись не найдена в проекте")
	}
	if len(rows) != 1 {
		return nil, conflict("Обнаружены неоднозначные связи")
	}
	return rows[0], nil
}
func (a *workspace) devices() (any, error) { return a.selection(false) }
func (a *workspace) export() (any, error)  { return a.selection(true) }

const refsFrom = ` FROM device_references d
 LEFT JOIN kips k ON k.deviceReferenceId=d.id AND k.project_id=d.project_id
 LEFT JOIN zras z ON z.deviceReferenceId=d.id AND z.project_id=d.project_id `
const refCategory = `CASE WHEN k.id IS NOT NULL THEN 'kip' WHEN z.id IS NOT NULL THEN 'zra' ELSE 'unknown' END`
const refColumns = `d.id,d.posDesignation,d.description,d.deviceType,d.systemCode,d.parentSystem,d.plcType,d.exVersion,d.revision,` + refCategory + ` AS category`
const countsJoin = ` LEFT JOIN (SELECT reference_id,
 sum(CASE WHEN s.type='AI' THEN a.quantity ELSE 0 END) AI,
 sum(CASE WHEN s.type='AO' THEN a.quantity ELSE 0 END) AO,
 sum(CASE WHEN s.type='DI' THEN a.quantity ELSE 0 END) DI,
 sum(CASE WHEN s.type='DO' THEN a.quantity ELSE 0 END) DO,
 sum(CASE WHEN s.type='NET' THEN a.quantity ELSE 0 END) NET,
 sum(CASE WHEN s.type='VAR' THEN a.quantity ELSE 0 END) VAR
 FROM assignments a JOIN signals s ON s.id=a.signal_id GROUP BY reference_id) qty ON qty.reference_id=d.id `
const countColumns = `COALESCE(qty.AI,0) AI,COALESCE(qty.AO,0) AO,COALESCE(qty.DI,0) DI,COALESCE(qty.DO,0) DO,COALESCE(qty.NET,0) NET,COALESCE(qty.VAR,0) VAR`
const systemLabel = "COALESCE(NULLIF(d.systemCode,''),'Без системы')"

func (a *workspace) selection(export bool) (any, error) {
	q := a.request.URL.Query()
	limit, e := idValue(q.Get("limit"), 50, 200)
	if e != nil {
		return nil, invalid()
	}
	offset := 0
	if q.Has("offset") {
		offset, e = strconv.Atoi(q.Get("offset"))
		if e != nil || offset < 0 {
			return nil, invalid()
		}
	}
	order := map[string]string{"": "d.posDesignation", "posDesignation": "d.posDesignation", "deviceType": "d.deviceType", "systemCode": systemLabel, "description": "d.description", "category": refCategory, "plcType": "d.plcType", "AI": "AI", "AO": "AO", "DI": "DI", "DO": "DO", "NET": "NET", "VAR": "VAR"}[q.Get("sort")]
	if order == "" {
		return nil, invalid()
	}
	if q.Get("order") == "desc" {
		order += " DESC"
	} else if q.Get("order") != "" && q.Get("order") != "asc" {
		return nil, invalid()
	}
	where := " WHERE d.project_id=?"
	args := []any{a.project}
	scope := q.Get("scope")
	if !export && scope != "" {
		return nil, invalid()
	}
	switch scope {
	case "all":
	case "selected":
		ids := strings.Split(q.Get("ids"), ",")
		if len(ids) > 10000 {
			return nil, invalid()
		}
		for _, id := range ids {
			n, err := strconv.Atoi(id)
			if err != nil || n < 1 {
				return nil, invalid()
			}
			args = append(args, n)
		}
		where += " AND d.id IN (" + placeholders(len(ids)) + ")"
	case "", "filter":
		if term := strings.TrimSpace(q.Get("q")); term != "" {
			if len([]rune(term)) > 255 {
				return nil, invalid()
			}
			fields := []string{"d.posDesignation", "d.deviceType", "d.description", "d.systemCode", "d.parentSystem", "d.plcType", "d.exVersion"}
			for _, group := range []struct {
				prefix string
				keys   []string
			}{{"k.", kipFields}, {"z.", zraFields}} {
				for _, key := range group.keys[2 : len(group.keys)-2] {
					fields = append(fields, group.prefix+key)
				}
			}
			where += " AND instr(fold(concat_ws(char(10)," + strings.Join(fields, ",") + ")),?)>0"
			args = append(args, strings.ToLower(term))
		}
		if category := q.Get("category"); category != "" {
			where += " AND " + refCategory + "=?"
			args = append(args, category)
		}
		if kind := q.Get("deviceType"); kind != "" {
			where += " AND d.deviceType=?"
			args = append(args, kind)
		}
	default:
		return nil, invalid()
	}
	var groups []record
	if !export {
		groups, e = a.records("SELECT "+systemLabel+" AS name,count(*) AS total"+refsFrom+where+" GROUP BY 1 ORDER BY 1", args...)
		if e != nil {
			return nil, e
		}
	}
	if sys := q.Get("system"); sys != "" && (scope == "" || scope == "filter") {
		where += " AND " + systemLabel + "=?"
		args = append(args, sys)
	}
	source := refsFrom + countsJoin + where
	query := "SELECT " + refColumns + "," + countColumns + source + " ORDER BY " + order + ",d.id"
	if export {
		rows, e := a.records(query, args...)
		if e != nil {
			return nil, e
		}
		if scope == "selected" && len(rows) != len(args)-1 {
			return nil, invalid()
		}
		sheet, e := registryXLSX(rows)
		return download{"Реестр.xlsx", xlsxType, sheet}, e
	}
	totals, e := a.one("SELECT count(*) total,COALESCE(sum(AI),0) AI,COALESCE(sum(AO),0) AO,COALESCE(sum(DI),0) DI,COALESCE(sum(DO),0) DO,COALESCE(sum(NET),0) NET,COALESCE(sum(VAR),0) VAR"+source, args...)
	if e != nil {
		return nil, e
	}
	items, e := a.records(query+" LIMIT ? OFFSET ?", append(args, limit, offset)...)
	if e != nil {
		return nil, e
	}
	return record{"items": items, "limit": limit, "offset": offset, "total": totals["total"], "groups": groups, "totals": totals}, nil
}

const xlsxType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

func registryXLSX(rows []record) ([]byte, error) {
	records := [][]any{}
	for _, r := range rows {
		records = append(records, []any{r["posDesignation"], r["deviceType"], r["description"], r["systemCode"], r["plcType"], r["exVersion"], r["AI"], r["AO"], r["DI"], r["DO"], r["NET"], r["VAR"]})
	}
	return makeXLSX("Устройства", []sheetColumn{{"Обозначение", 26}, {"Тип устройства", 28}, {"Описание", 55}, {"Система", 18}, {"ПЛК", 18}, {"Ex", 15}, {"AI", 10}, {"AO", 10}, {"DI", 10}, {"DO", 10}, {"NET", 10}, {"VAR", 10}}, records, true)
}
func (a *workspace) detail(id int) (record, error) {
	row, e := a.one("SELECT "+refColumns+","+countColumns+refsFrom+countsJoin+" WHERE d.project_id=? AND d.id=?", a.project, id)
	if e != nil {
		return nil, e
	}
	for _, k := range []string{"kip", "zra"} {
		rows, e := a.records("SELECT * FROM "+k+"s WHERE deviceReferenceId=? AND project_id=?", id, a.project)
		if e != nil {
			return nil, e
		}
		if len(rows) > 0 {
			row[k] = rows[0]
		}
	}
	for key, sql := range map[string]string{
		"assignments": "SELECT a.signal_id signalId,a.quantity count,s.name,s.type FROM assignments a JOIN signals s ON s.id=a.signal_id WHERE a.project_id=? AND a.reference_id=? ORDER BY s.id",
		"links":       "SELECT d.id documentId,d.name,v.id versionId,v.version_number version,l.page FROM drawing_links l JOIN document_versions v ON v.id=l.version_id JOIN documents d ON d.id=v.document_id AND d.project_id=l.project_id WHERE l.project_id=? AND l.reference_id=? ORDER BY v.id,l.page"} {
		row[key], e = a.records(sql, a.project, id)
		if e != nil {
			return nil, e
		}
	}
	return row, nil
}
func (a *workspace) card() (any, error) {
	id, e := routeID(a.request, "id")
	if e != nil {
		return nil, invalid()
	}
	row, e := a.detail(id)
	if e != nil {
		return nil, e
	}
	row["history"], e = a.records("SELECT h.id,u.username,h.recorded,h.before_data AS previous,h.after_data AS current FROM device_history h JOIN users u ON h.actor=u.id WHERE h.project_id=? AND h.reference_id=? ORDER BY h.id DESC", a.project, id)
	return row, e
}
func (a *workspace) catalog() (any, error) {
	signals, e := a.records("SELECT s.id,s.name,s.type FROM signals s JOIN project_signals p ON s.id=p.signal_id WHERE p.project_id=? ORDER BY s.type,s.name", a.project)
	if e != nil {
		return nil, e
	}
	docs, e := a.records("SELECT d.id documentId,d.name,v.id versionId,v.version_number version FROM documents d JOIN document_versions v ON d.id=v.document_id WHERE d.project_id=? AND lower(v.filename) LIKE '%.pdf' ORDER BY d.name,v.version_number DESC", a.project)
	if e != nil {
		return nil, e
	}
	kinds, e := a.records("SELECT DISTINCT deviceType AS name FROM device_references WHERE project_id=? ORDER BY name", a.project)
	return record{"signals": signals, "documents": docs, "kinds": kinds}, e
}
func (a *workspace) update(table string, fields record, id int) error {
	keys, args := sortedFields(fields)
	if len(keys) == 0 {
		return nil
	}
	for i := range keys {
		keys[i] += "=?"
	}
	result, e := a.Exec("UPDATE "+table+" SET "+strings.Join(keys, ",")+" WHERE id=? AND project_id=?", append(args, id, a.project)...)
	if e != nil {
		return e
	}
	count, e := result.RowsAffected()
	if e != nil || count != 1 {
		return fmt.Errorf("invalid update count")
	}
	return nil
}

type assignment struct {
	SignalID int `json:"signalId"`
	Count    int `json:"count"`
}
type link struct {
	VersionID int `json:"versionId"`
	Page      int `json:"page"`
}
type changeDevice struct {
	Revision    int                        `json:"revision"`
	Reference   map[string]json.RawMessage `json:"reference"`
	Kip         json.RawMessage            `json:"kip"`
	Zra         json.RawMessage            `json:"zra"`
	Assignments *[]assignment              `json:"assignments"`
	Links       *[]link                    `json:"links"`
}

func (a *workspace) save() (any, error) {
	var body changeDevice
	if e := a.decode(&body); e != nil {
		return nil, e
	}
	return a.saveCard(body)
}

func (a *workspace) saveCard(body changeDevice) (any, error) {
	create := a.request.Method == "POST"
	var old record
	var id int
	ref, ok := referenceFields(body.Reference, create)
	if !ok || body.Reference["projectId"] != nil {
		return nil, invalid()
	}
	ref["updatedAt"] = nowSQL()
	if create {
		if body.Revision != 0 {
			return nil, invalid()
		}
		ref["createdAt"] = ref["updatedAt"]
		ref["project_id"] = a.project
		n, e := insertReferenceFields(a.Tx, a.request, "device_references", ref)
		if e != nil {
			return nil, e
		}
		id = int(n)
	} else {
		var e error
		id, e = routeID(a.request, "id")
		if e != nil {
			return nil, invalid()
		}
		old, e = a.detail(id)
		if e != nil {
			return nil, e
		}
		if old["revision"] != int64(body.Revision) {
			return nil, conflict("Карточка изменена другим пользователем. Ваш черновик сохранён на экране.")
		}
		ref["revision"] = body.Revision + 1
		if e = a.update("device_references", ref, id); e != nil {
			return nil, e
		}
	}
	if body.Kip != nil && body.Zra != nil {
		return nil, invalid()
	}
	for _, spec := range []struct {
		key, other string
		raw        json.RawMessage
		fields     []string
	}{{"kip", "zra", body.Kip, kipFields}, {"zra", "kip", body.Zra, zraFields}} {
		if spec.raw == nil {
			continue
		}
		if old[spec.other] != nil {
			return nil, invalid()
		}
		fields, valid := relatedFields(spec.raw, spec.fields)
		if !valid {
			return nil, invalid()
		}
		var patch map[string]json.RawMessage
		if json.Unmarshal(spec.raw, &patch) != nil {
			return nil, invalid()
		}
		for _, key := range spec.fields[2 : len(spec.fields)-2] {
			if string(patch[key]) == "null" {
				fields[key] = nil
			}
		}
		if len(patch) != len(fields) {
			return nil, invalid()
		}
		fields["updatedAt"] = nowSQL()
		if prior, exists := old[spec.key].(record); exists {
			if e := a.update(spec.key+"s", fields, int(prior["id"].(int64))); e != nil {
				return nil, e
			}
		} else {
			fields["project_id"] = a.project
			fields["deviceReferenceId"] = id
			fields["createdAt"] = fields["updatedAt"]
			if _, e := insertReferenceFields(a.Tx, a.request, spec.key+"s", fields); e != nil {
				return nil, e
			}
		}
	}
	if body.Assignments != nil {
		if _, e := a.Exec("DELETE FROM assignments WHERE reference_id=? AND project_id=?", id, a.project); e != nil {
			return nil, e
		}
		seen := map[int]bool{}
		for _, v := range *body.Assignments {
			if v.Count < 1 || v.Count > 1000000 || seen[v.SignalID] {
				return nil, invalid()
			}
			seen[v.SignalID] = true
			res, e := a.Exec("INSERT INTO assignments SELECT project_id,?,signal_id,? FROM project_signals WHERE project_id=? AND signal_id=?", id, v.Count, a.project, v.SignalID)
			if e != nil {
				return nil, e
			}
			if n, e := res.RowsAffected(); e != nil || n != 1 {
				return nil, invalid()
			}
		}
	}
	if body.Assignments != nil {
		if e := a.guardLoops(id); e != nil {
			return nil, e
		}
	}
	if body.Links != nil {
		if _, e := a.Exec("DELETE FROM drawing_links WHERE reference_id=? AND project_id=?", id, a.project); e != nil {
			return nil, e
		}
		for _, v := range *body.Links {
			var file version
			if v.Page < 1 || file.scan(a.QueryRow("SELECT "+versionColumns+" FROM document_versions WHERE id=? AND document_id IN (SELECT id FROM documents WHERE project_id=?)", v.VersionID, a.project)) != nil || !strings.HasSuffix(strings.ToLower(file.filename), ".pdf") {
				return nil, invalid()
			}
			if _, _, err := a.server.renderPDF(a.request.Context(), file, v.Page, 100); err != nil {
				return nil, err
			}
			if _, e := a.Exec("INSERT INTO drawing_links VALUES(?,?,?,?)", a.project, id, v.VersionID, v.Page); e != nil {
				return nil, e
			}
		}
	}
	row, e := a.detail(id)
	if e != nil {
		return nil, e
	}
	_, e = a.Exec("INSERT INTO device_history(project_id,reference_id,actor,before_data,after_data) VALUES(?,?,?,?,?)", a.project, id, a.user.ID, encodeJSON(old), encodeJSON(row))
	return row, e
}

func (a *workspace) linkedDevices() (any, error) {
	id, e := routeID(a.request, "id")
	if e != nil {
		return nil, invalid()
	}
	rows, e := a.records(`SELECT d.id,d.posDesignation,l.page,v.version_number version
 FROM drawing_links l JOIN device_references d ON d.id=l.reference_id AND d.project_id=l.project_id
 JOIN document_versions v ON v.id=l.version_id JOIN documents doc ON doc.id=v.document_id AND doc.project_id=l.project_id
 WHERE doc.id=? AND l.project_id=? ORDER BY v.version_number,l.page,d.posDesignation`, id, a.project)
	return record{"items": rows, "total": len(rows), "offset": 0, "limit": len(rows)}, e
}
