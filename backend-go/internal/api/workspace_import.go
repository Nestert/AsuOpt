package api

import (
	"bytes"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"
)

type csvRowError struct {
	Line    int    `json:"line"`
	Key     string `json:"key"`
	Column  string `json:"column"`
	Problem string `json:"problem"`
	Action  string `json:"action"`
}

type importReport struct {
	Missing    []string            `json:"missing"`
	Unused     []string            `json:"unused"`
	Shared     []string            `json:"shared"`
	RowErrors  []csvRowError       `json:"rowErrors"`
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

func (p *importReport) mapColumns(fields []csvField, indexes map[string]int, override map[string]string) error {
	usage := map[string]int{}
	for _, field := range fields {
		key := field.key
		if col, ok := override[key]; ok {
			if _, exists := indexes[col]; col != "" && !exists {
				return bad("CSV_MAPPING", "Столбец CSV не найден. Проверьте файл и выберите столбцы заново.")
			}
			p.Mapping[key] = col
			delete(override, key)
		} else {
			for _, col := range field.aliases {
				if _, ok := indexes[col]; ok {
					p.Mapping[key] = col
					break
				}
			}
		}
		if col := p.Mapping[key]; col != "" {
			usage[col]++
		} else if field.required {
			p.Missing = append(p.Missing, key)
			p.note("Не сопоставлено обязательное поле «" + field.header + "». Выберите столбец CSV или добавьте его в файл.")
		}
	}
	if len(override) > 0 {
		return bad("CSV_MAPPING", "Неизвестное поле проекта. Проверьте сопоставление CSV заново.")
	}
	for _, col := range p.Headers {
		if usage[col] == 0 {
			p.Unused = append(p.Unused, col)
		}
		if usage[col] > 1 {
			p.Shared = append(p.Shared, col)
		}
	}
	return nil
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
	p := &importReport{Mapping: map[string]string{}, Notes: []string{}, Missing: []string{}, Unused: []string{}, Shared: []string{}, RowErrors: []csvRowError{}}
	if kind == "assign" {
		return a.assignImported(p, apply)
	}
	fields := csvFields(kind)
	if len(fields) == 0 {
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
	if !utf8.Valid(raw) || bytes.IndexByte(raw, 0) >= 0 {
		return nil, bad("CSV_ENCODING", "Кодировка CSV не подходит. Сохраните файл в UTF-8 без нулевых байтов.")
	}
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
	if e != nil {
		if pe, ok := e.(*csv.ParseError); ok {
			return nil, bad("CSV_FORMAT", fmt.Sprintf("Строка %d. Нарушен формат CSV. Проверьте разделители и закройте кавычки.", pe.StartLine))
		}
		return nil, bad("CSV_FORMAT", "Не удалось прочитать CSV. Проверьте разделители и кавычки.")
	}
	if len(sample.Headers) == 0 {
		return nil, bad("CSV_FORMAT", "Пустой CSV. Добавьте заголовки и хотя бы одну строку данных.")
	}
	if len(sample.Headers) > 256 {
		return nil, bad("CSV_FORMAT", "В CSV больше 256 столбцов. Удалите лишние столбцы.")
	}
	if sample.TotalRows == 0 {
		return nil, bad("CSV_FORMAT", "В CSV есть только заголовки. Добавьте хотя бы одну строку данных.")
	}
	p.Headers, p.Sample, p.Total = sample.Headers, sample.SampleData, sample.TotalRows
	indexes := map[string]int{}
	for i, name := range p.Headers {
		if strings.TrimSpace(name) == "" {
			return nil, bad("CSV_HEADERS", fmt.Sprintf("Столбец %d в CSV без названия. Заполните заголовок или удалите столбец.", i+1))
		}
		if prev, exists := indexes[name]; exists {
			return nil, bad("CSV_HEADERS", fmt.Sprintf("В CSV одинаковые заголовки столбцов %d и %d. Переименуйте один из них.", prev+1, i+1))
		}
		indexes[name] = i
	}
	override := map[string]string{}
	if m := r.PostForm.Get("columnMap"); m != "" && json.Unmarshal([]byte(m), &override) != nil {
		return nil, bad("CSV_MAPPING", "Не удалось прочитать сопоставление CSV. Повторите проверку файла.")
	}
	p.Fields = csvFieldInfo(kind)
	if e := p.mapColumns(fields, indexes, override); e != nil {
		return nil, e
	}
	if len(p.Missing) > 0 {
		p.Invalid = p.Total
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
		v, key, related, issue := p.validateRow(kind, fields, indexes, row, line)
		if issue != nil {
			p.Invalid++
			msg := fmt.Sprintf("Строка %d. %s. %s", line, issue.Problem, issue.Action)
			if apply {
				return nil, bad("CSV_ROW", msg)
			}
			if len(p.RowErrors) < 30 {
				p.RowErrors = append(p.RowErrors, *issue)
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

func (p *importReport) validateRow(kind string, fields []csvField, indexes map[string]int, row []string, line int) (map[string]string, [2]string, record, *csvRowError) {
	v := map[string]string{}
	related := record{}
	key := [2]string{}
	fail := func(field, problem, action string) *csvRowError {
		return &csvRowError{line, field, p.Mapping[field], problem, action}
	}
	if len(row) != len(p.Headers) {
		return nil, key, nil, fail("", fmt.Sprintf("Ячеек %d, заголовков %d", len(row), len(p.Headers)), "Проверьте разделители и заключите текст с разделителем в двойные кавычки.")
	}
	for _, f := range fields {
		col := p.Mapping[f.key]
		value := ""
		if col != "" {
			value = strings.TrimSpace(row[indexes[col]])
			if f.clean {
				value = strings.Join(strings.Fields(value), " ")
			}
		}
		if len(value) > 65536 {
			return nil, key, nil, fail(f.key, "Слишком длинное значение в столбце «"+col+"»", "Сократите значение до 65 536 байт в UTF-8.")
		}
		if value == "" {
			if f.required {
				return nil, key, nil, fail(f.key, "Пустое поле «"+col+"»", "Заполните поле «"+f.header+"» или выберите другой столбец.")
			}
			value = f.fallback
		}
		v[f.key] = value
	}
	if kind == "signals" {
		typ := strings.ToUpper(v["signalType"])
		switch typ {
		case "ANALOG INPUT", "ANALOG OUTPUT", "DIGITAL INPUT", "DIGITAL OUTPUT", "АНАЛОГОВЫЙ ВХОД", "АНАЛОГОВЫЙ ВЫХОД", "ЦИФРОВОЙ ВХОД", "ЦИФРОВОЙ ВЫХОД":
			typ = canonicalSignalType(typ)
		case "ДИСКРЕТНЫЙ ВХОД":
			typ = "DI"
		case "ДИСКРЕТНЫЙ ВЫХОД":
			typ = "DO"
		}
		if !slices.Contains(csvSignalTypes, typ) {
			return nil, key, nil, fail("signalType", "Неизвестный вид сигнала", "Укажите один из кодов "+strings.Join(csvSignalTypes, ", ")+".")
		}
		key = [2]string{v["category"] + " - " + v["description"], typ}
		if utf8.RuneCountInString(key[0]) > 255 {
			return nil, key, nil, fail("description", "Слишком длинное название сигнала", "Сократите «Категория - Описание сигнала» до 255 символов.")
		}
		for _, k := range []string{"connectionType", "voltage"} {
			if utf8.RuneCountInString(v[k]) > 255 {
				return nil, key, nil, fail(k, "Слишком длинное значение в столбце «"+p.Mapping[k]+"»", "Сократите текст до 255 символов.")
			}
		}
	} else {
		key[0] = v["posDesignation"]
		for _, f := range fields[6:] {
			value := v[f.key]
			if value == "" {
				continue
			}
			if f.key == "controlPoints" || f.key == "fittingsCount" {
				n, err := strconv.ParseInt(value, 10, 32)
				if err != nil || n < 0 {
					return nil, key, nil, fail(f.key, "Некорректное количество в столбце «"+p.Mapping[f.key]+"»", f.format+".")
				}
				related[f.key] = n
			} else {
				related[f.key] = value
			}
		}
	}
	return v, key, related, nil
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
