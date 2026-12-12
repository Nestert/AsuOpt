package api

import (
	"encoding/json"
	"fmt"
	eng "github.com/Nestert/AsuOpt/backend-go/internal/engineering"
	"io"
	"maps"
	"net/http"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
)

func parseWorkbook(raw []byte, o bookOptions) (*bookSource, error) {
	b, err := eng.ReadBook(raw)
	if err != nil {
		return nil, bad("XLSX", "Не удалось прочитать XLSX. "+err.Error())
	}
	info, err := describeBook(b, o)
	if err != nil {
		return nil, err
	}
	s := findSheet(b, info.Sheet)
	src := &bookSource{Info: info}
	if info.Kind == "p7" {
		src.P7, err = eng.ParseP7(b)
		if err != nil {
			return nil, bad("P7", err.Error())
		}
	} else {
		src, err = readRegister(s, info, o)
		if err != nil {
			return nil, err
		}
	}
	for _, sheet := range b.Sheets {
		if sheet != s && (info.Kind != "p7" || sheet.Name != "Группы сигналов") {
			continue
		}
		if len(sheet.Missing) > 0 {
			src.Problems = append(src.Problems, eng.Problem{Level: "error", Code: "missing_values", Sheet: sheet.Name, Message: "Нет сохранённых результатов формул. Пересчитайте и сохраните книгу в Excel. Проверьте " + strings.Join(sheet.Missing[:min(5, len(sheet.Missing))], ", ")})
		}
	}
	return src, nil
}

func (a *workspace) importBooks() (any, error) {
	if a.user.Role != "admin" {
		return nil, forbidden()
	}
	r := a.request
	out := newWorkbookReport()
	prev, err := a.loadBooks()
	if err != nil {
		return nil, err
	}
	next := maps.Clone(prev)
	writing := r.Method == "POST"
	reserve := r.URL.Query().Get("reserve")
	apply := false
	var accepted []string
	if writing {
		r.Body = http.MaxBytesReader(nil, r.Body, 65<<20)
		if err = r.ParseMultipartForm(1 << 20); err != nil {
			return nil, bad("EXCEL_FORM", "Выберите файлы XLSX общим размером до 64 МиБ")
		}
		defer r.MultipartForm.RemoveAll()
		action := r.PostForm.Get("action")
		if action != "preview" && action != "apply" {
			return nil, invalid()
		}
		apply = action == "apply"
		reserve = r.PostForm.Get("reserve")
		files := r.MultipartForm.File["file"]
		if len(files) < 1 || len(files) > 6 {
			return nil, bad("EXCEL_FILES", "Выберите от одной до шести книг, по одной на профиль")
		}
		options := make([]bookOptions, len(files))
		if text := r.PostForm.Get("options"); text != "" && (json.Unmarshal([]byte(text), &options) != nil || len(options) != len(files)) {
			return nil, invalid()
		}
		if text := r.PostForm.Get("accept"); text != "" && json.Unmarshal([]byte(text), &accepted) != nil {
			return nil, invalid()
		}
		var total int64
		for i, h := range files {
			total += h.Size
			if !strings.EqualFold(filepath.Ext(h.Filename), ".xlsx") || h.Size > 32<<20 || total > 64<<20 {
				return nil, bad("EXCEL_SIZE", "Нужны книги XLSX до 32 МиБ каждая, всего до 64 МиБ")
			}
			f, e := h.Open()
			if e != nil {
				return nil, e
			}
			data, e := io.ReadAll(f)
			f.Close()
			if e != nil {
				return nil, e
			}
			src, e := parseWorkbook(data, options[i])
			if e != nil {
				return nil, e
			}
			kind := src.Info.Kind
			if next[kind].raw != nil {
				return nil, bad("EXCEL_DUP", "Для каждого профиля можно выбрать только одну книгу. Выберите разные профили или загрузите книги по очереди.")
			}
			next[kind] = savedBook{src, h.Filename, digest(data), data}
			out.Files = append(out.Files, src.Info)
		}
	}
	live, err := a.loadBookLive()
	if err != nil {
		return nil, err
	}
	model := next.model(out)
	if reserve != "" {
		n, e := strconv.Atoi(reserve)
		if e != nil || n < 0 || n > 100 {
			return nil, bad("RESERVE", "Резерв должен быть целым числом от 0 до 100 %")
		}
		out.Reserve = n
	}
	out.History, err = a.records(`SELECT w.id,w.recorded,u.username actor,w.summary FROM workbook_revisions w JOIN users u ON u.id=w.actor WHERE w.project_id=? ORDER BY w.id DESC LIMIT 100`, a.project)
	if err != nil {
		return nil, err
	}
	if !writing {
		for o, i := range live.physicalIndex {
			live.physical[i].Basis = model.loops[o].Basis
		}
		out.Cabinets = eng.Summarize(live.physical, out.Reserve)
		return out, nil
	}
	out.Cabinets = eng.Summarize(model.generated(), out.Reserve)
	type revision struct {
		Hash    string
		Options bookOptions
	}
	state := map[string]revision{}
	for k, b := range next {
		state[k] = revision{b.checksum, b.src.Info.bookOptions}
	}
	out.Token = digest([]byte(encodeJSON([]any{a.project, live.fingerprint, state, out.Reserve, out.History, out.Files})))
	if apply && (r.Header.Get("If-Match") == "" || r.Header.Get("If-Match") != out.Token) {
		return nil, conflict("Данные проекта, файлы или сопоставление изменились. Повторите проверку.")
	}
	sync := &importSync{a: a, old: prev.model(newWorkbookReport()), next: model, live: live, out: out, accept: map[string]bool{}}
	sync.managed = map[occurrence]bool{}
	sync.pending = map[string]string{}
	for _, b := range prev {
		for _, pair := range b.src.Managed {
			sync.managed[occurrence{pair[0], pair[1]}] = true
		}
		maps.Copy(sync.pending, b.src.PendingRenames)
	}
	if err = sync.run(); err != nil {
		return nil, err
	}
	if !apply {
		return out, nil
	}
	for _, p := range out.Problems {
		if p.Level == "error" {
			return nil, bad("EXCEL_INVALID", "Исправьте ошибки и повторите проверку. "+p.Message)
		}
		if p.Level == "warning" && r.PostForm.Get("acknowledge") != "yes" {
			return nil, bad("EXCEL_WARNINGS", "Проверьте предупреждения перед применением")
		}
	}
	allowed := map[string]bool{}
	added := 0
	for _, c := range out.Changes {
		switch c.Status {
		case "new":
			added++
		case "missing":
		default:
			allowed[c.Key] = true
		}
	}
	for _, key := range accepted {
		if !allowed[key] || sync.accept[key] {
			return nil, invalid()
		}
		sync.accept[key] = true
	}
	sync.apply = true
	out.Changes = []bookChange{}
	out.Problems = nil
	if err = sync.run(); err != nil {
		return nil, err
	}
	var labels []string
	for _, kind := range slices.Sorted(maps.Keys(next)) {
		b := next[kind]
		b.src.PendingRenames = map[string]string{}
		for from, to := range sync.renamed {
			if sync.refs[to] == 0 && model.refs[to].source == kind {
				b.src.PendingRenames[to] = from
			}
		}
		if b.src.P7 != nil {
			b.src.P7.Reserve = out.Reserve
			b.src.Managed = nil
			for _, o := range sortedOccurrences(sync.managed) {
				b.src.Managed = append(b.src.Managed, [2]string{o.tag, o.key})
			}
		}
		if b.raw == nil {
			if _, err = a.Exec("UPDATE workbook_sources SET model=? WHERE project_id=? AND profile=?", encodeJSON(b.src), a.project, kind); err != nil {
				return nil, err
			}
			continue
		}
		labels = append(labels, b.filename+" ("+b.checksum[:12]+")")
		_, err = a.Exec(`INSERT INTO workbook_sources(project_id,profile,filename,checksum,original,model)
  VALUES(?,?,?,?,?,?) ON CONFLICT(project_id,profile) DO UPDATE SET filename=excluded.filename,
  checksum=excluded.checksum,original=excluded.original,model=excluded.model`, a.project, kind, b.filename, b.checksum, b.raw, encodeJSON(b.src))
		if err != nil {
			return nil, err
		}
	}
	summary := fmt.Sprintf("%s · новых записей %d · подтверждено изменений %d", strings.Join(labels, ", "), added, len(accepted))
	if _, err = a.Exec("INSERT INTO workbook_revisions(project_id,actor,recorded,summary) VALUES(?,?,?,?)", a.project, a.user.ID, nowSQL(), summary); err != nil {
		return nil, err
	}
	return record{"applied": true, "summary": summary}, nil
}
