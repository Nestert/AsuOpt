package api

import (
	"encoding/json"
	"fmt"
	"github.com/Nestert/AsuOpt/backend-go/internal/engineering"
	"strings"
)

func (a *workspace) loadBooks() (bookSet, error) {
	rows, e := a.records("SELECT profile,filename,checksum,model FROM workbook_sources WHERE project_id=? ORDER BY profile", a.project)
	if e != nil {
		return nil, e
	}
	books := bookSet{}
	for _, row := range rows {
		var src bookSource
		profile := row["profile"].(string)
		if json.Unmarshal([]byte(row["model"].(string)), &src) != nil || !src.validProfile(profile) {
			return nil, conflict("Повреждена модель сохранённой книги. Проверьте профиль и восстановите исходник из резервной копии.")
		}
		books[profile] = savedBook{&src, row["filename"].(string), row["checksum"].(string), nil}
	}
	return books, nil
}

// Reuse the import field list before a persisted model can supply column names.
func (src *bookSource) validProfile(profile string) bool {
	if src.Info.Kind != profile || (profile == "p7") != (src.P7 != nil) {
		return false
	}
	switch profile {
	case "p7":
		return len(src.Items) == 0
	case "list-kip", "list-zra", "kip", "zra", "signals":
	default:
		return false
	}
	keys := map[string]bool{}
	for _, f := range csvFields(src.Info.baseKind()) {
		keys[f.key] = true
	}
	for _, it := range src.Items {
		for key := range it.Values {
			if !keys[key] {
				return false
			}
		}
	}
	return true
}

type bookLive struct {
	refs          map[string]record
	signals       map[string]record
	loops         map[occurrence]record
	pairs         map[[2]int64]record
	byName        map[string]record
	taken         map[string]occurrence
	physical      []engineering.Signal
	physicalIndex map[occurrence]int
	docs          map[int64][]string
	loopCount     map[int64]int
	fingerprint   string
}

func bookText(row record, key string) string {
	if v := row[key]; v != nil {
		return fmt.Sprint(v)
	}
	return ""
}
func sigName(name, typ string) string { return typ + "\x00" + xlKey(name) }
func (a *workspace) loadBookLive() (*bookLive, error) {
	l := &bookLive{refs: map[string]record{}, signals: map[string]record{}, loops: map[occurrence]record{}, byName: map[string]record{}, taken: map[string]occurrence{}, docs: map[int64][]string{}, loopCount: map[int64]int{}}
	l.physicalIndex = map[occurrence]int{}
	l.pairs = map[[2]int64]record{}
	refs, err := a.records(`SELECT d.*,b.tag sourceTag FROM device_references d LEFT JOIN workbook_refs b ON b.project_id=d.project_id AND b.reference_id=d.id WHERE d.project_id=? ORDER BY d.id`, a.project)
	if err != nil {
		return nil, err
	}
	byID := map[any]record{}
	for _, r := range refs {
		byID[r["id"]] = r
		l.refs[r["posDesignation"].(string)] = r
	}
	for _, r := range refs {
		if tag := bookText(r, "sourceTag"); tag != "" {
			l.refs[tag] = r
		}
	}
	for _, kind := range []string{"kip", "zra"} {
		items, err := a.records("SELECT * FROM "+kind+"s WHERE project_id=? ORDER BY id", a.project)
		if err != nil {
			return nil, err
		}
		for _, r := range items {
			d := byID[r["deviceReferenceId"]]
			if d == nil {
				continue
			}
			d["subKind"] = kind
			d["subID"] = r["id"]
			d["subExVersion"] = r["exVersion"]
			for _, f := range csvFields(kind)[6:] {
				if f.key != "exVersion" {
					d[f.key] = r[f.key]
				}
			}
		}
	}
	signals, err := a.records(`SELECT s.*,b.key sourceKey FROM signals s JOIN project_signals p ON p.signal_id=s.id
 LEFT JOIN workbook_signals b ON b.project_id=p.project_id AND b.signal_id=p.signal_id WHERE p.project_id=? ORDER BY s.id`, a.project)
	if err != nil {
		return nil, err
	}
	for _, r := range signals {
		if key := bookText(r, "sourceKey"); key != "" {
			l.signals[key] = r
		}
		l.byName[sigName(bookText(r, "name"), bookText(r, "type"))] = r
	}
	rows, err := a.records(`SELECT a.reference_id rid,a.signal_id sid,a.quantity,s.type,b.key sourceKey,l.* FROM assignments a
 JOIN signals s ON s.id=a.signal_id LEFT JOIN workbook_signals b ON b.project_id=a.project_id AND b.signal_id=a.signal_id
 LEFT JOIN signal_loops l ON l.project_id=a.project_id AND l.reference_id=a.reference_id AND l.signal_id=a.signal_id
 WHERE a.project_id=? ORDER BY a.reference_id,a.signal_id,l.ordinal`, a.project)
	if err != nil {
		return nil, err
	}
	for _, r := range rows {
		ref := byID[r["rid"]]
		tag := bookText(ref, "sourceTag")
		key := bookText(r, "sourceKey")
		ordinal, _ := r["ordinal"].(int64)
		o := occurrence{tag, key}
		if ordinal <= 1 {
			l.pairs[[2]int64{r["rid"].(int64), r["sid"].(int64)}] = r
		}
		if tag != "" && key != "" && (ordinal == 0 || ordinal == 1) {
			l.loops[o] = r
		}
		if ordinal > 0 {
			l.loopCount[r["rid"].(int64)]++
			if ordinal != 1 || tag == "" || key == "" {
				o = occurrence{"", ""}
			}
			for _, k := range []string{"tag", "variable"} {
				if v := bookText(r, k); v != "" {
					l.taken[k+":"+strings.ToUpper(v)] = o
				}
			}
			if bookText(r, "nature") == "physical" && bookText(r, "cabinet") != "" {
				l.physicalIndex[o] = len(l.physical)
				l.physical = append(l.physical, engineering.Signal{Cabinet: bookText(r, "cabinet"), Type: bookText(r, "type")})
			}
		}
	}
	docs, err := a.records(`SELECT l.reference_id id,d.name,v.version_number version,l.page FROM drawing_links l JOIN document_versions v ON v.id=l.version_id JOIN documents d ON d.id=v.document_id WHERE l.project_id=? ORDER BY l.reference_id,v.id,l.page`, a.project)
	if err != nil {
		return nil, err
	}
	for _, d := range docs {
		id := d["id"].(int64)
		l.docs[id] = append(l.docs[id], fmt.Sprintf("%v · v%v, стр. %v", d["name"], d["version"], d["page"]))
	}
	l.fingerprint = digest([]byte(encodeJSON([]any{refs, signals, rows, docs})))
	return l, nil
}
