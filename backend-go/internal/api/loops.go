package api

import (
	"maps"
	"strconv"
	"strings"
)

var loopFields = []string{
	"nature", "tag", "cabinet", "plc", "station", "module", "slot", "channel", "address", "interface",
	"cable", "core", "terminal", "variable", "dataType", "scada", "note",
}

const loopSource = `SELECT d.id referenceId, s.id signalId, a.quantity, d.revision,
 d.posDesignation, d.description, d.systemCode, s.name, s.type
 FROM assignments a
 JOIN device_references d ON d.project_id=a.project_id AND d.id=a.reference_id
 JOIN project_signals p ON p.project_id=a.project_id AND p.signal_id=a.signal_id
 JOIN signals s ON s.id=p.signal_id
 WHERE a.project_id=? AND a.quantity>0`

type loopKey struct{ ReferenceID, SignalID, Ordinal int }

// Legacy I/O types can have a user-selected nature. NET and VAR have
// dedicated natures and never occupy a physical channel.
func fixedNature(kind any) string {
	switch kind {
	case "NET":
		return "network"
	case "VAR":
		return "logical"
	}
	return ""
}

func (a *workspace) loopRow(k loopKey) (record, error) {
	if k.ReferenceID <= 0 || k.SignalID <= 0 || k.Ordinal <= 0 {
		return nil, invalid()
	}
	row, e := a.one(loopSource+" AND a.reference_id=? AND a.signal_id=? AND a.quantity>=?", a.project, k.ReferenceID, k.SignalID, k.Ordinal)
	if e != nil {
		return nil, e
	}
	saved, e := a.records("SELECT "+strings.Join(loopFields, ",")+" FROM signal_loops WHERE project_id=? AND reference_id=? AND signal_id=? AND ordinal=?", a.project, k.ReferenceID, k.SignalID, k.Ordinal)
	if e != nil {
		return nil, e
	}
	row["ordinal"] = k.Ordinal
	for _, field := range loopFields {
		row[field] = ""
	}
	if len(saved) > 0 {
		maps.Copy(row, saved[0])
	}
	return row, nil
}

func (a *workspace) loopPassport() (any, error) {
	q := a.request.URL.Query()
	ref, _ := strconv.Atoi(q.Get("ref"))
	signal, _ := strconv.Atoi(q.Get("signal"))
	ordinal, _ := strconv.Atoi(q.Get("ordinal"))
	row, e := a.loopRow(loopKey{ref, signal, ordinal})
	if e != nil {
		return nil, e
	}
	row["links"], e = a.records(`SELECT d.id documentId,d.name,v.id versionId,v.version_number version,l.page
 FROM drawing_links l JOIN document_versions v ON v.id=l.version_id
 JOIN documents d ON d.id=v.document_id AND d.project_id=l.project_id
 WHERE l.project_id=? AND l.reference_id=? ORDER BY d.name,v.id,l.page`, a.project, ref)
	return row, e
}

type loopFilter struct {
	term, state, kind string
	offset, limit     int
	ioOnly            bool
}

func (a *workspace) loops() (any, error) {
	q := a.request.URL.Query()
	limit, e := idValue(q.Get("limit"), 50, 200)
	if e != nil {
		return nil, invalid()
	}
	f := loopFilter{term: strings.ToLower(strings.TrimSpace(q.Get("q"))), state: q.Get("state"), kind: q.Get("type"), limit: limit}
	if q.Has("offset") {
		f.offset, e = strconv.Atoi(q.Get("offset"))
	}
	if e != nil || f.offset < 0 || len([]rune(f.term)) > 255 {
		return nil, invalid()
	}
	switch f.state {
	case "", "empty", "placed", "physical", "network", "logical", "unclassified":
	default:
		return nil, invalid()
	}
	switch f.kind {
	case "", "AI", "AO", "DI", "DO", "NET", "VAR":
	default:
		return nil, invalid()
	}
	items, total, e := a.selectLoops(f)
	return record{"items": items, "total": total, "offset": f.offset, "limit": limit}, e
}

func (a *workspace) loopExport() ([]record, error) {
	return a.filteredLoopExport(false)
}

func (a *workspace) filteredLoopExport(ioOnly bool) ([]record, error) {
	const maxRows = 50000
	var total int
	sql := "SELECT COALESCE(sum(a.quantity),0) FROM assignments a JOIN signals s ON s.id=a.signal_id WHERE a.project_id=?"
	if ioOnly {
		sql += " AND s.type NOT IN ('NET','VAR')"
	}
	e := a.QueryRow(sql, a.project).Scan(&total)
	if e != nil {
		return nil, e
	}
	if total > maxRows {
		return nil, &requestError{422, "LOOP_LIMIT", "Выгрузка превышает 50 000 экземпляров сигналов"}
	}
	rows, _, e := a.selectLoops(loopFilter{limit: maxRows, ioOnly: ioOnly})
	return rows, e
}

func (f loopFilter) match(row record) bool {
	switch f.state {
	case "empty":
		if row["nature"] != "" {
			return false
		}
	case "placed":
		if row["channel"] == "" {
			return false
		}
	case "physical", "logical", "network", "unclassified":
		if row["nature"] != f.state {
			return false
		}
	}
	if f.term == "" {
		return true
	}
	for _, v := range row {
		if s, ok := v.(string); ok && strings.Contains(strings.ToLower(s), f.term) {
			return true
		}
	}
	return false
}

// Quantities are authoritative. A run of unedited occurrences costs one
// filter check, even if the assignment contains a million signals.
func (a *workspace) selectLoops(f loopFilter) ([]record, int, error) {
	assignments, e := a.records(loopSource+" ORDER BY d.posDesignation,d.id,s.type,s.name,s.id", a.project)
	if e != nil {
		return nil, 0, e
	}
	saved, e := a.records("SELECT reference_id,signal_id,ordinal,"+strings.Join(loopFields, ",")+" FROM signal_loops WHERE project_id=? ORDER BY reference_id,signal_id,ordinal", a.project)
	if e != nil {
		return nil, 0, e
	}
	byPair := map[[2]any][]record{}
	for _, r := range saved {
		pair := [2]any{r["reference_id"], r["signal_id"]}
		delete(r, "reference_id")
		delete(r, "signal_id")
		byPair[pair] = append(byPair[pair], r)
	}
	items := []record{}
	total := 0
	appendRun := func(row record, start, end int) {
		if end < start || !f.match(row) {
			return
		}
		skip := max(0, f.offset-total)
		total += end - start + 1
		if skip > end-start {
			return
		}
		for ordinal := start + skip; ordinal <= end && len(items) < f.limit; ordinal++ {
			item := maps.Clone(row)
			item["ordinal"] = ordinal
			items = append(items, item)
		}
	}
	for _, r := range assignments {
		if (f.kind != "" && r["type"] != f.kind) || (f.ioOnly && fixedNature(r["type"]) != "") {
			continue
		}
		pair := [2]any{r["referenceId"], r["signalId"]}
		count := int(r["quantity"].(int64))
		for _, key := range loopFields {
			r[key] = ""
		}
		next := 1
		for _, detail := range byPair[pair] {
			n := int(detail["ordinal"].(int64))
			if n > count {
				return nil, 0, conflict("Паспорт за пределами количества сигналов")
			}
			appendRun(r, next, n-1)
			item := maps.Clone(r)
			maps.Copy(item, detail)
			appendRun(item, n, n)
			next = n + 1
		}
		appendRun(r, next, count)
	}
	return items, total, nil
}
