package api

import (
	"bytes"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"
)

type importReport struct {
	Headers    []string            `json:"headers"`
	Sample     []map[string]string `json:"sampleData"`
	Fields     []record            `json:"fields"`
	Mapping    map[string]string   `json:"mapping"`
	Total      int                 `json:"total"`
	Added      int                 `json:"added"`
	Duplicates int                 `json:"duplicates"`
	Invalid    int                 `json:"invalid"`
	Notes      []string            `json:"notes"`
	Token      string              `json:"token"`
}

func (a *workspace) checkImportPreview(p *importReport, apply bool, data ...any) error {
	p.Token = digest([]byte(encodeJSON([]any{a.project, data})))
	if expected := a.request.Header.Get("If-Match"); apply && expected != "" && expected != p.Token {
		return conflict("Состав проекта изменился. Повторите проверку.")
	}
	return nil
}

func (p *importReport) note(message string) {
	if len(p.Notes) < 30 {
		p.Notes = append(p.Notes, message)
	}
}

func importColumns(kind string) []importDeviceField {
	if kind == "signals" {
		return []importDeviceField{
			{"category", "Категория", true}, {"signalType", "Вид сигнала", true}, {"description", "Описание сигнала", true},
			{"connectionType", "Тип подключения", true}, {"voltage", "Напряжение", true},
		}
	}
	common := []importDeviceField{{"posDesignation", "Позиционное обозначение ОТХ", true}, {"deviceType", "Тип прибора", true}, {"description", "Описание", true}, {"systemCode", "Код системы", true}, {"parentSystem", "Родительская система", true}, {"plcType", "Тип ПЛК", true}}
	if kind == "zra" {
		common[0].header = "Позиция запорной арматуры"
		common[1].header = "Тип устройства"
		common[2].header = "Описание (ТЕМП)"
		return append(common, zraCSVFields...)
	}
	return append(common, kipCSVFields...)
}

func (a *workspace) importCSV() (any, error) {
	if a.user.Role != "admin" {
		return nil, forbidden()
	}
	r := a.request
	r.Body = http.MaxBytesReader(nil, r.Body, maxCSVBytes+(1<<20))
	if r.ParseMultipartForm(1<<20) != nil {
		return nil, bad("CSV_FORM", "Проверьте формат формы и размер файла")
	}
	defer r.MultipartForm.RemoveAll()
	kind, action := r.PostForm.Get("kind"), r.PostForm.Get("action")
	if action != "preview" && action != "apply" {
		return nil, invalid()
	}
	apply := action == "apply"
	p := &importReport{Mapping: map[string]string{}, Notes: []string{}}
	if kind == "assign" {
		return a.assignImported(p, apply)
	}
	if kind != "kip" && kind != "zra" && kind != "signals" {
		return nil, invalid()
	}
	f, h, e := r.FormFile("file")
	if e != nil {
		return nil, bad("CSV_FILE", "Выберите файл CSV")
	}
	defer f.Close()
	if !strings.EqualFold(filepath.Ext(h.Filename), ".csv") || h.Size > maxCSVBytes {
		return nil, bad("CSV_FILE", "Нужен CSV до 10 МБ")
	}
	raw, e := io.ReadAll(io.LimitReader(f, maxCSVBytes+1))
	if e != nil || len(raw) > maxCSVBytes {
		return nil, invalid()
	}
	raw = bytes.TrimPrefix(raw, []byte("\xef\xbb\xbf"))
	sep := ','
	headerLen := func(delim rune) int {
		c := csv.NewReader(bytes.NewReader(raw))
		c.Comma = delim
		row, err := c.Read()
		if err != nil {
			return 0
		}
		return len(row)
	}
	if headerLen(';') > headerLen(',') {
		sep = ';'
	}
	sample, e := sampleCSV(raw, sep)
	if e != nil || len(sample.Headers) == 0 || len(sample.Headers) > 256 || sample.TotalRows == 0 {
		return nil, bad("CSV_FORMAT", "Нужен CSV в UTF-8 с заголовками и данными, до 256 столбцов")
	}
	p.Headers, p.Sample, p.Total = sample.Headers, sample.SampleData, sample.TotalRows
	indexes := map[string]int{}
	for i, name := range p.Headers {
		if _, exists := indexes[name]; exists || strings.TrimSpace(name) == "" {
			return nil, bad("CSV_HEADERS", "Укажите уникальные непустые заголовки")
		}
		indexes[name] = i
	}
	override := map[string]string{}
	if m := r.PostForm.Get("columnMap"); m != "" && json.Unmarshal([]byte(m), &override) != nil {
		return nil, invalid()
	}
	fields := importColumns(kind)
	for _, field := range fields {
		key := field.key
		p.Fields = append(p.Fields, record{"key": key, "label": field.header})
		aliases := []string{field.header, key}
		if key == "posDesignation" {
			aliases = append(aliases, "Позиционное обозначение ОАС\n (ТЕМП)", "Обозначение", "Позиция")
		}
		if key == "deviceType" {
			aliases = append(aliases, "Тип устройства")
			if kind == "zra" {
				aliases = append(aliases, "Конструктивное исполнение")
			}
		}
		if col, ok := override[key]; ok {
			if _, exists := indexes[col]; col != "" && !exists {
				return nil, invalid()
			}
			p.Mapping[key] = col
			delete(override, key)
		} else {
			for _, col := range aliases {
				if _, ok := indexes[col]; ok {
					p.Mapping[key] = col
					break
				}
			}
		}
	}
	if len(override) > 0 {
		return nil, invalid()
	}
	required := []string{"posDesignation", "deviceType"}
	if kind == "zra" {
		required = required[:1]
	}
	if kind == "signals" {
		required = []string{"category", "signalType", "description"}
	}
	for _, key := range required {
		if p.Mapping[key] == "" {
			p.Invalid = p.Total
			for _, field := range fields {
				if field.key == key {
					p.note("Выберите столбец «" + field.header + "»")
				}
			}
		}
	}
	if p.Invalid > 0 {
		if apply {
			return nil, bad("CSV_MAPPING", p.Notes[0])
		}
		return p, nil
	}

	// Only project members participate in duplicate detection. The first valid row wins.
	query := "SELECT posDesignation name,'' type FROM device_references WHERE project_id=? ORDER BY id"
	if kind == "signals" {
		query = "SELECT s.name,s.type FROM signals s JOIN project_signals p ON p.signal_id=s.id WHERE p.project_id=? ORDER BY s.id"
	}
	existing, e := a.records(query, a.project)
	if e != nil {
		return nil, e
	}
	if e = a.checkImportPreview(p, apply, kind, digest(raw), p.Mapping, existing); e != nil {
		return nil, e
	}
	seen := map[[2]string]bool{}
	identity := func(name, typ string) [2]string {
		if kind == "signals" {
			name = strings.ToLower(strings.TrimSpace(name))
		}
		return [2]string{name, typ}
	}
	for _, v := range existing {
		seen[identity(fmt.Sprint(v["name"]), fmt.Sprint(v["type"]))] = true
	}
	reader := csv.NewReader(bytes.NewReader(raw))
	reader.Comma = sep
	reader.FieldsPerRecord = -1
	if _, e = reader.Read(); e != nil {
		return nil, invalid()
	}
	for i := 1; i <= p.Total; i++ {
		row, e := reader.Read()
		if e != nil {
			return nil, invalid()
		}
		line, _ := reader.FieldPos(0)
		v := map[string]string{}
		problem := ""
		if len(row) != len(p.Headers) {
			problem = "Количество ячеек не совпадает с заголовком"
		} else {
			for _, field := range fields {
				col := p.Mapping[field.key]
				if col == "" {
					continue
				}
				value := strings.TrimSpace(row[indexes[col]])
				if field.clean {
					value = strings.Join(strings.Fields(value), " ")
				}
				if len(value) > 65536 || strings.IndexByte(value, 0) >= 0 {
					problem = "Недопустимое значение в столбце «" + col + "»"
					break
				}
				v[field.key] = value
			}
			for _, key := range required {
				if v[key] == "" {
					problem = "Пустое поле «" + p.Mapping[key] + "»"
					break
				}
			}
		}
		key := [2]string{v["posDesignation"], ""}
		related := record{}
		if kind == "signals" {
			typ := strings.ToUpper(v["signalType"])
			switch typ {
			case "AI", "AO", "DI", "DO":
			case "ANALOG INPUT", "ANALOG OUTPUT", "DIGITAL INPUT", "DIGITAL OUTPUT", "АНАЛОГОВЫЙ ВХОД", "АНАЛОГОВЫЙ ВЫХОД", "ЦИФРОВОЙ ВХОД", "ЦИФРОВОЙ ВЫХОД":
				typ = canonicalSignalType(typ)
			case "ДИСКРЕТНЫЙ ВХОД":
				typ = "DI"
			case "ДИСКРЕТНЫЙ ВЫХОД":
				typ = "DO"
			default:
				if problem == "" {
					problem = "Вид сигнала должен быть AI, AO, DI или DO"
				}
			}
			key = [2]string{v["category"] + " - " + v["description"], typ}
			for _, value := range []string{key[0], v["connectionType"], v["voltage"]} {
				if len([]rune(value)) > 255 {
					problem = "Название, подключение и напряжение ограничены 255 символами"
				}
			}
		} else {
			for _, field := range fields[6:] {
				value := v[field.key]
				if value == "" {
					continue
				}
				if field.key == "controlPoints" || field.key == "fittingsCount" {
					n, err := strconv.ParseInt(value, 10, 32)
					if err != nil || n < 0 {
						problem = "Некорректное количество в столбце «" + field.header + "»"
						break
					}
					related[field.key] = n
				} else {
					related[field.key] = value
				}
			}
			if kind == "zra" {
				if v["deviceType"] == "" {
					v["deviceType"] = "Запорная арматура"
				}
				if related["valveType"] == nil {
					related["valveType"] = "Неизвестный"
				}
			}
		}
		if problem != "" {
			p.Invalid++
			msg := fmt.Sprintf("Строка %d. %s", line, problem)
			if apply {
				return nil, bad("CSV_ROW", msg)
			}
			p.note(msg)
			continue
		}
		unique := identity(key[0], key[1])
		if seen[unique] {
			p.Duplicates++
			p.note(fmt.Sprintf("Строка %d. Повтор «%s»", line, key[0]))
			continue
		}
		seen[unique] = true
		p.Added++
		if !apply {
			continue
		}
		if kind == "signals" {
			_, e = a.insertProjectSignal(record{"name": key[0], "type": key[1], "category": v["category"], "description": v["description"], "connectionType": v["connectionType"], "voltage": v["voltage"]})
		} else {
			e = a.insertImportedDevice(kind, v, related)
		}
		if e != nil {
			return nil, e
		}
	}
	return p, nil
}

func (a *workspace) insertImportedDevice(kind string, v map[string]string, related record) error {
	stamp := nowSQL()
	ref := record{"createdAt": stamp, "updatedAt": stamp, "project_id": a.project}
	for _, key := range []string{"posDesignation", "deviceType", "description", "systemCode", "parentSystem", "plcType", "exVersion"} {
		if v[key] != "" {
			ref[key] = v[key]
		}
	}
	id, e := insertReferenceFields(a.Tx, a.request, "device_references", ref)
	if e != nil {
		return e
	}
	related["deviceReferenceId"] = id
	related["project_id"] = a.project
	related["createdAt"] = stamp
	related["updatedAt"] = stamp
	if _, e = insertReferenceFields(a.Tx, a.request, kind+"s", related); e != nil {
		return e
	}
	return a.importHistory(int(id), nil)
}

func (a *workspace) importHistory(id int, old record) error {
	current, e := a.detail(id)
	if e != nil {
		return e
	}
	_, e = a.Exec("INSERT INTO device_history(project_id,reference_id,actor,before_data,after_data) VALUES(?,?,?,?,?)", a.project, id, a.user.ID, encodeJSON(old), encodeJSON(current))
	return e
}

func (a *workspace) assignImported(p *importReport, apply bool) (any, error) {
	signals, e := a.records("SELECT s.id,s.name,s.type,s.category FROM signals s JOIN project_signals p ON p.signal_id=s.id WHERE p.project_id=? AND s.category IS NOT NULL ORDER BY s.id", a.project)
	if e != nil {
		return nil, e
	}
	categories := map[string][]int64{}
	for _, s := range signals {
		key := normalizedImportCategory(s["category"].(string))
		if key != "" {
			categories[key] = append(categories[key], s["id"].(int64))
		}
	}
	rows, e := a.records("SELECT d.id,d.posDesignation,d.revision,coalesce(k.connectionScheme,z.category,'') category"+refsFrom+" WHERE d.project_id=? ORDER BY d.id", a.project)
	if e != nil {
		return nil, e
	}
	existing, e := a.records("SELECT reference_id,signal_id FROM assignments WHERE project_id=? ORDER BY reference_id,signal_id", a.project)
	if e != nil {
		return nil, e
	}
	if e = a.checkImportPreview(p, apply, "assign", signals, rows, existing); e != nil {
		return nil, e
	}
	seen := map[[2]any]bool{}
	for _, v := range existing {
		seen[[2]any{v["reference_id"], v["signal_id"]}] = true
	}
	for _, row := range rows {
		id := int(row["id"].(int64))
		var missing []int64
		for _, signal := range categories[normalizedImportCategory(row["category"].(string))] {
			p.Total++
			pair := [2]any{row["id"], signal}
			if seen[pair] {
				p.Duplicates++
				continue
			}
			seen[pair] = true
			missing = append(missing, signal)
		}
		if len(missing) == 0 {
			continue
		}
		p.Added += len(missing)
		p.note(fmt.Sprintf("%s · %s · +%d", row["posDesignation"], row["category"], len(missing)))
		if !apply {
			continue
		}
		old, e := a.detail(id)
		if e != nil {
			return nil, e
		}
		for _, signal := range missing {
			if _, e = a.Exec("INSERT INTO assignments(project_id,reference_id,signal_id,quantity) VALUES(?,?,?,1)", a.project, id, signal); e != nil {
				return nil, e
			}
		}
		if e = a.update("device_references", record{"revision": row["revision"].(int64) + 1, "updatedAt": nowSQL()}, id); e != nil {
			return nil, e
		}
		if e = a.importHistory(id, old); e != nil {
			return nil, e
		}
	}
	return p, nil
}
