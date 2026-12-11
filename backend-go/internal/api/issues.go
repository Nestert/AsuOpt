package api

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"
)

func digest(data []byte) string            { return fmt.Sprintf("%x", sha256.Sum256(data)) }
func (a *workspace) preview() (any, error) { return a.prepareIssue(false) }
func (a *workspace) issue() (any, error)   { return a.prepareIssue(true) }
func (a *workspace) prepareIssue(save bool) (any, error) {
	if save && a.user.Role != "admin" {
		return nil, forbidden()
	}
	var b struct {
		Token   string
		Comment string
	}
	if save && (a.decode(&b) != nil || len([]rune(b.Comment)) > 2000) {
		return nil, invalid()
	}
	c, blocked, e := a.inspect()
	if e != nil {
		return nil, e
	}
	var number int
	if e = a.QueryRow("SELECT coalesce(max(number),0)+1 FROM issues WHERE project_id=?", a.project).Scan(&number); e != nil {
		return nil, e
	}
	raw, e := json.Marshal(c)
	if e != nil {
		return nil, e
	}
	token := digest(append(raw, []byte(fmt.Sprintf("/%d", number))...))
	if !save {
		covered := map[any]bool{}
		for _, rule := range c.Norms {
			covered[rule["kind"]] = true
		}
		without := 0
		for _, d := range c.Devices {
			if !covered[d["deviceType"]] {
				without++
			}
		}
		return record{"withoutNorm": without, "items": blocked, "token": token, "number": number, "devices": len(c.Devices), "documents": len(c.Documents), "signals": len(c.Signals), "total": len(blocked), "offset": 0, "limit": len(blocked)}, nil
	}
	if len(blocked) > 0 {
		return nil, conflict("Устраните замечания проверки")
	}
	if b.Token != token {
		return nil, conflict("Состав изменился. Повторите проверку перед выпуском.")
	}
	changes := []record{}
	if number > 1 {
		prev, e := a.frozen(number - 1)
		if e != nil {
			return nil, e
		}
		changes, e = diff(prev, raw)
		if e != nil {
			return nil, e
		}
	}
	meta := record{"number": number, "project": c.Project, "created": nowEvent(), "author": a.user.Username, "comment": strings.TrimSpace(b.Comment)}
	data, e := a.archive(c, meta, changes)
	if e != nil {
		return nil, e
	}
	sum := digest(data)
	_, e = a.Exec("INSERT INTO issues VALUES(?,?,?,?,?,?,?,?)", a.project, number, a.user.ID, meta["created"], meta["comment"], string(raw), sum, data)
	return record{"number": number, "sha256": sum}, e
}
func (a *workspace) issues() (any, error) {
	rows, e := a.records(`SELECT number,created,comment,digest sha256,u.username AS author,length(archive) bytes
 FROM issues i JOIN users u ON u.id=i.actor WHERE project_id=? ORDER BY number DESC`, a.project)
	return record{"items": rows, "total": len(rows), "offset": 0, "limit": len(rows)}, e
}
func (a *workspace) frozen(n int) ([]byte, error) {
	var data []byte
	if e := a.QueryRow("SELECT snapshot FROM issues WHERE project_id=? AND number=?", a.project, n).Scan(&data); e != nil {
		return nil, missing("Выпуск не найден")
	}
	return data, nil
}
func (a *workspace) compare() (any, error) {
	n, e := routeID(a.request, "number")
	base, err := strconv.Atoi(a.request.URL.Query().Get("base"))
	if e != nil || err != nil || base < 1 || n <= base {
		return nil, invalid()
	}
	prev, e := a.frozen(base)
	if e != nil {
		return nil, e
	}
	next, e := a.frozen(n)
	if e != nil {
		return nil, e
	}
	changes, e := diff(prev, next)
	return record{"items": changes, "total": len(changes), "limit": len(changes), "offset": 0}, e
}
func (a *workspace) download() (any, error) {
	n, e := routeID(a.request, "number")
	if e != nil {
		return nil, invalid()
	}
	var data []byte
	var sum string
	if e = a.QueryRow("SELECT archive,digest FROM issues WHERE project_id=? AND number=?", a.project, n).Scan(&data, &sum); e != nil {
		return nil, missing("Выпуск не найден")
	}
	if sum != digest(data) {
		return nil, conflict("Контрольная сумма выпуска не совпала")
	}
	return download{fmt.Sprintf("Проект_%d_Ревизия_%03d.zip", a.project, n), "application/zip", data}, nil
}

func diff(before, after []byte) ([]record, error) {
	flatten := func(raw []byte) (map[string]string, error) {
		var c composition
		if e := json.Unmarshal(raw, &c); e != nil {
			return nil, e
		}
		fields := map[string]string{}
		var add func(string, record)
		add = func(name string, r record) {
			for k, v := range r {
				switch k {
				case "updatedAt", "createdAt", "revision", "path", "project_id", "id", "deviceReferenceId":
					continue
				}
				if sub, ok := v.(record); ok {
					add(name+" / "+k, sub)
				} else if v != nil {
					fields[name+" / "+k] = fmt.Sprint(v)
				}
			}
		}
		add("Проект", c.Project)
		for _, r := range c.Devices {
			add(fmt.Sprintf("Позиция %v", r["id"]), r)
		}
		for _, r := range c.Signals {
			add(fmt.Sprintf("Позиция %v / Сигнал %v", r["referenceId"], r["signalId"]), r)
		}
		for _, r := range c.Loops {
			add(fmt.Sprintf("Позиция %v / Сигнал %v / Экземпляр %v", r["reference_id"], r["signal_id"], r["ordinal"]), r)
		}
		for _, r := range c.Norms {
			add(fmt.Sprintf("Нормы / %v", r["kind"]), r)
		}
		for _, r := range c.Links {
			add(fmt.Sprintf("Позиция %v / Версия %v / Лист %v", r["referenceId"], r["versionId"], r["page"]), r)
		}
		for _, r := range c.Documents {
			add(fmt.Sprintf("Документ %v", r["documentId"]), r)
		}
		return fields, nil
	}
	a, e := flatten(before)
	if e != nil {
		return nil, e
	}
	b, e := flatten(after)
	if e != nil {
		return nil, e
	}
	keys := []string{}
	for k := range a {
		keys = append(keys, k)
	}
	for k := range b {
		if _, ok := a[k]; !ok {
			keys = append(keys, k)
		}
	}
	sort.Strings(keys)
	out := []record{}
	for _, k := range keys {
		left, l := a[k]
		right, r := b[k]
		action := "Изменено"
		if !l {
			action = "Добавлено"
		} else if !r {
			action = "Удалено"
		} else if left == right {
			continue
		}
		out = append(out, record{"field": k, "action": action, "before": left, "after": right})
	}
	return out, nil
}
func (a *workspace) archive(c composition, meta record, changes []record) ([]byte, error) {
	var buffer bytes.Buffer
	z := zip.NewWriter(&buffer)
	hashes := map[string]string{}
	add := func(name string, data []byte) error {
		w, e := z.Create(name)
		if e != nil {
			return e
		}
		if _, e = w.Write(data); e != nil {
			return e
		}
		hashes[name] = digest(data)
		return nil
	}
	put := func(name string, columns []sheetColumn, rows [][]any) error {
		b, e := makeXLSX("Ведомость", columns, rows, true)
		if e != nil {
			return e
		}
		return add(name, b)
	}
	devices, e := registryXLSX(c.Devices)
	if e != nil {
		return nil, e
	}
	if e = add("01_Реестр_оборудования.xlsx", devices); e != nil {
		return nil, e
	}
	rows := [][]any{}
	for _, s := range c.Signals {
		rows = append(rows, []any{s["posDesignation"], s["type"], s["name"], s["count"]})
	}
	if e = put("02_Ведомость_сигналов.xlsx", []sheetColumn{{"Позиция", 30}, {"Тип", 12}, {"Сигнал", 50}, {"Количество", 16}}, rows); e != nil {
		return nil, e
	}
	rows = nil
	var total int64
	for _, d := range c.Documents {
		name := strings.Map(func(r rune) rune {
			if strings.ContainsRune("/\\:*?\"<>|", r) || r < 32 {
				return '_'
			}
			return r
		}, fmt.Sprint(d["filename"]))
		file := fmt.Sprintf("05_Чертежи/%v_v%v_%s", d["documentId"], d["version"], name)
		f, e := versionFile(a.server.FixtureRoot, d["path"].(string))
		if e != nil {
			return nil, e
		}
		data, e := io.ReadAll(io.LimitReader(f, maxDocumentBytes+1))
		f.Close()
		if e != nil {
			return nil, e
		}
		total += int64(len(data))
		if len(data) > maxDocumentBytes || total > 256<<20 {
			return nil, &requestError{413, "ISSUE_SIZE", "Размер файлов комплекта превышает лимит"}
		}
		if digest(data) != d["sha256"] {
			return nil, conflict("Файл изменился во время выпуска")
		}
		if e = add(file, data); e != nil {
			return nil, e
		}
		rows = append(rows, []any{d["name"], d["label"], d["version"], file, d["sha256"]})
	}
	if e = put("03_Перечень_документов.xlsx", []sheetColumn{{"Документ", 36}, {"Ревизия", 18}, {"Версия", 14}, {"Файл", 54}, {"SHA-256", 72}}, rows); e != nil {
		return nil, e
	}
	rows = nil
	for _, item := range changes {
		rows = append(rows, []any{item["field"], item["action"], item["before"], item["after"]})
	}
	if e = put("04_Ведомость_изменений.xlsx", []sheetColumn{{"Объект и поле", 60}, {"Действие", 18}, {"Было", 45}, {"Стало", 45}}, rows); e != nil {
		return nil, e
	}
	ctx, cancel := context.WithTimeout(a.request.Context(), 30*time.Second)
	defer cancel()
	cmd := pdfWorkerCommand(ctx, "python3", filepath.Join(filepath.Dir(a.server.PDFWorker), "export_signals_pdf.py"))
	payload := record{"headers": []string{"Проверка проекта", "Результат"}, "rows": [][]any{
		{"Проект", c.Project["name"]}, {"Выпуск", meta["number"]}, {"Автор", meta["author"]}, {"Дата", meta["created"]},
		{"Оборудование", len(c.Devices)}, {"Назначения сигналов", len(c.Signals)}, {"Согласованные документы", len(c.Documents)}, {"Незакрытые замечания", 0}, {"Блокирующие ошибки", 0}}}
	cmd.Stdin = strings.NewReader(encodeJSON(payload))
	report, e := cmd.Output()
	if e != nil {
		return nil, e
	}
	if e = add("06_Отчет_проверки.pdf", report); e != nil {
		return nil, e
	}
	if len(c.Loops) > 0 {
		devices, signals := map[any]any{}, map[any]any{}
		for _, d := range c.Devices {
			devices[d["id"]] = d["posDesignation"]
		}
		for _, s := range c.Signals {
			signals[s["signalId"]] = s["name"]
		}
		cols := []sheetColumn{{"Позиция", 22}, {"Сигнал", 36}, {"№", 8}, {"Природа", 16}, {"Обозначение", 22}, {"Шкаф", 16}, {"ПЛК", 14}, {"Станция", 16}, {"Модуль", 22}, {"Слот", 10}, {"Канал", 10}, {"Адрес", 14}, {"Интерфейс", 20}, {"Кабель", 18}, {"Жила", 12}, {"Клемма", 14}, {"Переменная", 25}, {"Тип данных", 14}, {"SCADA", 25}, {"Примечание", 40}}
		rows = nil
		for _, l := range c.Loops {
			row := []any{devices[l["reference_id"]], signals[l["signal_id"]], l["ordinal"]}
			for _, k := range loopFields {
				row = append(row, l[k])
			}
			rows = append(rows, row)
		}
		if e = put("07_Контуры.xlsx", cols, rows); e != nil {
			return nil, e
		}
	}
	meta["files"] = hashes
	for _, doc := range c.Documents {
		delete(doc, "path")
	}
	meta["snapshot"] = c
	manifest, e := json.MarshalIndent(meta, "", "  ")
	if e != nil {
		return nil, e
	}
	if e = add("manifest.json", manifest); e != nil {
		return nil, e
	}
	if e = z.Close(); e != nil {
		return nil, e
	}
	return buffer.Bytes(), nil
}
