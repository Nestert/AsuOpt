package api

import (
	"fmt"
	"github.com/Nestert/AsuOpt/backend-go/internal/engineering"
	"maps"
	"slices"
	"strconv"
	"strings"
)

type bookOptions struct {
	Kind    string         `json:"kind"`
	Sheet   string         `json:"sheet"`
	Header  int            `json:"header"`
	Mapping map[string]int `json:"mapping"`
	Primary map[int]string `json:"primary"`
}
type bookInfo struct {
	bookOptions
	Sheets   []string   `json:"sheets"`
	Columns  []string   `json:"columns"`
	Fields   []record   `json:"fields"`
	Hidden   int        `json:"hidden"`
	Examples [][]string `json:"examples"`
}
type sourceItem struct {
	Row     int
	Tag     string
	Aliases []string
	Values  map[string]string
	Extra   map[string]string
}
type bookSource struct {
	Managed        [][2]string
	PendingRenames map[string]string
	Info           bookInfo
	Items          []sourceItem
	P7             *engineering.P7
	Problems       []engineering.Problem
}

func xlCol(n int) string {
	s := ""
	for n > 0 {
		n--
		s = string(rune('A'+n%26)) + s
		n /= 26
	}
	return s
}
func xlText(row []string, n int) string {
	if n < 1 || n > len(row) {
		return ""
	}
	return strings.TrimSpace(row[n-1])
}
func xlKey(s string) string { return strings.ToLower(strings.Join(strings.Fields(s), " ")) }
func findSheet(book *engineering.Book, name string) *engineering.Sheet {
	for _, s := range book.Sheets {
		if s.Name == name {
			return s
		}
	}
	return nil
}
func (i bookInfo) baseKind() string { return strings.TrimPrefix(i.Kind, "list-") }

// Score recognized column labels, never worksheet order or workbook.active.
func guessRegister(b *engineering.Book, info *bookInfo) {
	best := -1
	requested := info.bookOptions
	for _, kind := range []string{"kip", "zra", "signals"} {
		if requested.Kind != "" && requested.Kind != "auto" && requested.Kind != kind {
			continue
		}
		names := map[string]int{}
		for _, f := range csvFields(kind) {
			for _, alias := range f.aliases {
				names[xlKey(alias)] = 1
			}
			names[xlKey(f.header)] = 2
		}
		for _, s := range b.Sheets {
			if requested.Sheet != "" && s.Name != requested.Sheet {
				continue
			}
			for _, n := range slices.Sorted(maps.Keys(s.Rows)) {
				if requested.Header != 0 && n != requested.Header {
					continue
				}
				if requested.Header == 0 && n > 100 && best >= 0 {
					break
				}
				score := 0
				for _, label := range s.Rows[n] {
					score += names[xlKey(label)]
				}
				if score > best {
					best = score
					info.bookOptions.Kind = kind
					info.bookOptions.Sheet = s.Name
					info.bookOptions.Header = n
				}
			}
		}
	}
}

func listNumbering(row []string) bool {
	for j := 1; j <= 5; j++ {
		if xlText(row, j) != strconv.Itoa(j) {
			return false
		}
	}
	return true
}
func describeBook(b *engineering.Book, o bookOptions) (bookInfo, error) {
	info := bookInfo{bookOptions: o}
	if len(b.Sheets) == 0 {
		return info, bad("SHEETS", "Нет листов в книге")
	}
	for _, s := range b.Sheets {
		info.Sheets = append(info.Sheets, s.Name)
	}
	known := map[string]string{"list-kip": "Перечень КИП", "list-zra": "Перечень ЗРА", "p7": "Оборудование"}
	if info.Kind == "" || info.Kind == "auto" {
		for _, k := range []string{"list-kip", "list-zra", "p7"} {
			if findSheet(b, known[k]) != nil && (k != "p7" || findSheet(b, "Группы сигналов") != nil) {
				info.Kind = k
				break
			}
		}
	}
	if known[info.Kind] == "" {
		guessRegister(b, &info)
	}
	if known[info.Kind] == "" && !slices.Contains([]string{"kip", "zra", "signals"}, info.Kind) {
		return info, invalid()
	}
	if info.Sheet == "" || info.Kind == "p7" {
		info.Sheet = known[info.Kind]
		if info.Sheet == "" {
			info.Sheet = b.Sheets[0].Name
		}
	}
	s := findSheet(b, info.Sheet)
	if s == nil {
		return info, bad("SHEET", "Не найден лист «"+info.Sheet+"». Выберите подходящий профиль.")
	}
	info.Hidden = s.Hidden
	if info.Kind == "p7" {
		info.Header = 1
		return info, nil
	}
	fields := csvFieldInfo(info.baseKind())
	if len(fields) == 0 {
		return info, invalid()
	}
	info.Fields = fields
	defaults := map[string]int{}
	isList := strings.HasPrefix(info.Kind, "list-")
	if isList {
		if info.Header == 0 {
			info.Header = 2
		}
		defaults = map[string]int{"unitArea": 1, "systemCode": 3, "parentSystem": 4, "posDesignation": 6}
		if info.Kind == "list-kip" {
			maps.Copy(defaults, map[string]int{"deviceType": 7, "measuringLimits": 8, "environmentCharacteristics": 12, "exVersion": 13, "description": 16, "manufacturer": 17, "article": 18, "measureUnit": 19, "scale": 20, "connectionScheme": 21, "power": 22, "docLink": 24, "signalPurpose": 26, "note": 35, "completeness": 36})
		} else {
			maps.Copy(defaults, map[string]int{"designType": 7, "valveType": 8, "emergencyPosition": 9, "actuatorType": 10, "nominalDiameter": 13, "pressureRating": 14, "pipeMaterial": 15, "medium": 16, "exVersion": 17, "description": 18, "controlPanel": 19, "airConsumption": 20, "connectionSize": 21, "fittingsCount": 22, "tubeDiameter": 23, "solenoidType": 24, "limitSwitchType": 25, "positionerType": 26, "note": 30})
		}
	}
	keys := map[string][]string{}
	for _, f := range fields {
		for _, a := range f["aliases"].([]string) {
			keys[xlKey(a)] = append(keys[xlKey(a)], f["key"].(string))
		}
	}
	if info.Header == 0 {
		score := -1
		for _, n := range slices.Sorted(maps.Keys(s.Rows)) {
			if n > 100 && score >= 0 {
				break
			}
			count := 0
			for _, label := range s.Rows[n] {
				if len(keys[xlKey(label)]) > 0 {
					count++
				}
			}
			if count > score {
				score = count
				info.Header = n
			}
		}
	}
	h := s.Rows[info.Header]
	if len(h) == 0 || len(h) > 256 {
		return info, bad("HEADER", "Выберите непустую строку заголовков до 256 столбцов")
	}
	width := len(h)
	for _, n := range slices.Sorted(maps.Keys(s.Rows)) {
		if n <= info.Header || isList && n == info.Header+1 && listNumbering(s.Rows[n]) {
			continue
		}
		r := s.Rows[n]
		if len(r) > 256 {
			return info, bad("COLUMNS", "Допускается до 256 столбцов")
		}
		width = max(width, len(r))
		if len(info.Examples) < 3 {
			info.Examples = append(info.Examples, r)
		}
	}
	info.Mapping = map[string]int{}
	// Use list column positions only when the headers match. A moved column must never silently acquire its neighbour's meaning.
	for j := 1; j <= width; j++ {
		label := xlText(h, j)
		info.Columns = append(info.Columns, xlCol(j)+" · "+strings.Join(strings.Fields(label), " "))
		for _, k := range keys[xlKey(label)] {
			if info.Mapping[k] == 0 {
				info.Mapping[k] = j
			}
		}
	}
	alt := map[string]string{"unitArea": "Отделение", "systemCode": "Код отделения", "parentSystem": "Код оборудования", "measuringLimits": "Диапазон измерений", "measureUnit": "Единица измерения", "article": "Заказной код", "description": "Описание", "environmentCharacteristics": "Характеристики среды", "signalPurpose": "Назначение прибора", "valveType": "Тип арматуры", "pipeMaterial": "Материал трубопровода", "medium": "Характеристики среды"}
	for _, f := range fields {
		key := f["key"].(string)
		if n := defaults[key]; n > 0 {
			want := xlKey(alt[key])
			if want != "" {
				for j, c := range h {
					if xlKey(c) == want || key == "signalPurpose" && strings.HasPrefix(xlKey(c), want) {
						info.Mapping[key] = j + 1
						if j+1 == n {
							break
						}
					}
				}
			}
		}
		if n, ok := o.Mapping[key]; ok {
			if n < 0 || n > width {
				return info, invalid()
			}
			info.Mapping[key] = n
		}
	}
	return info, nil
}

func readRegister(s *engineering.Sheet, info bookInfo, o bookOptions) (*bookSource, error) {
	src := &bookSource{Info: info}
	kind := info.baseKind()
	isList := strings.HasPrefix(info.Kind, "list-")
	note := func(n int, level, code, message string) {
		src.Problems = append(src.Problems, engineering.Problem{Level: level, Sheet: s.Name, Row: n, Code: code, Message: message})
	}
	used := map[int]string{}
	for _, f := range info.Fields {
		key := f["key"].(string)
		j := info.Mapping[key]
		if j == 0 && f["required"] == true {
			note(info.Header, "error", "mapping", "Укажите столбец «"+f["label"].(string)+"»")
		}
		if j > 0 && used[j] != "" {
			note(info.Header, "error", "shared", "Столбец "+xlCol(j)+" выбран дважды")
		}
		used[j] = key
	}
	if len(src.Problems) > 0 {
		return src, nil
	}
	seen := map[string]int{}
	for _, n := range slices.Sorted(maps.Keys(s.Rows)) {
		if n <= info.Header || isList && n == info.Header+1 && listNumbering(s.Rows[n]) {
			continue
		}
		row := s.Rows[n]
		v := map[string]string{}
		extra := map[string]string{}
		nonempty := false
		for j, raw := range row {
			value := strings.TrimSpace(raw)
			if value == "" {
				continue
			}
			if used[j+1] == "" {
				extra[info.Columns[j]] = value
			} else {
				nonempty = true
			}
		}
		if !nonempty {
			if len(extra) > 0 {
				note(n, "warning", "unmapped", "Нет данных в выбранных столбцах. Строка пропущена.")
			}
			continue
		}
		for _, f := range info.Fields {
			key := f["key"].(string)
			j := info.Mapping[key]
			value := xlText(row, j)
			if key == "fittingsCount" || key == "controlPoints" {
				if value == "-" || value == "—" || value == "–" {
					value = ""
				}
				if value != "" {
					num, err := strconv.ParseInt(value, 10, 32)
					if err != nil || num < 0 {
						note(n, "error", "number", xlCol(j)+" · "+f["label"].(string)+" — нужно целое неотрицательное число")
					} else {
						value = strconv.FormatInt(num, 10)
					}
				}
			}
			if value == "" && f["required"] == true {
				note(n, "error", "required", xlCol(j)+" · заполните «"+f["label"].(string)+"»")
			}
			if value == "" {
				value = f["default"].(string)
			}
			if len(value) > 65536 || strings.ContainsRune(value, 0) {
				return nil, bad("CELL", "Слишком длинное или недопустимое значение "+xlCol(j)+strconv.Itoa(n))
			}
			if j != 0 || value != "" {
				v[key] = value
			}
		}
		it := sourceItem{Row: n, Values: v, Extra: extra}
		if kind == "signals" {
			v["signalType"] = strings.ToUpper(v["signalType"])
			if !slices.Contains([]string{"DI", "DO", "AI", "AO", "NET", "VAR"}, v["signalType"]) {
				note(n, "error", "type", "Допустимы DI, DO, AI, AO, NET, VAR")
			}
			it.Tag = v["category"] + " - " + v["description"]
			if len([]rune(it.Tag)) > 255 {
				note(n, "error", "name", "Сократите название сигнала до 255 символов")
			}
			if prev := seen[xlKey(it.Tag)+"|"+v["signalType"]]; prev > 0 {
				note(n, "error", "duplicate", fmt.Sprintf("Повтор строки %d", prev))
			}
			seen[xlKey(it.Tag)+"|"+v["signalType"]] = n
		} else {
			var tags []string
			for _, line := range strings.FieldsFunc(v["posDesignation"], func(r rune) bool { return r == '\n' || r == '\r' }) {
				tag := strings.TrimSpace(line)
				if tag == "" {
					continue
				}
				if len([]rune(tag)) > 255 {
					note(n, "error", "tag", "Тэг превышает 255 символов")
				}
				if prev := seen[xlKey(tag)]; prev > 0 {
					note(n, "error", "duplicate", fmt.Sprintf("Тэг %s уже встречается в строке %d", tag, prev))
				}
				seen[xlKey(tag)] = n
				tags = append(tags, tag)
			}
			if len(tags) == 0 {
				continue
			}
			it.Tag = tags[len(tags)-1]
			if len(tags) > 1 {
				if chosen := o.Primary[n]; chosen != "" {
					if !slices.Contains(tags, chosen) {
						return nil, invalid()
					}
					it.Tag = chosen
				}
				for _, tag := range tags {
					if tag != it.Tag {
						it.Aliases = append(it.Aliases, tag)
					}
				}
				note(n, "warning", "pair", "Подтвердите основной тэг "+it.Tag+". Связанные компоненты сохранятся отдельно.")
			}
			v["posDesignation"] = it.Tag
			if isList && len(tags) == 1 && xlText(row, 5) != "" && xlText(row, 4)+"-"+xlText(row, 5) != it.Tag {
				note(n, "warning", "tag_parts", "Полный тэг отличается от сочетания кодов D и E. Используется "+it.Tag)
			}
		}
		src.Items = append(src.Items, it)
		if len(src.Items) > 20000 {
			return nil, bad("ROWS", "Ограничение — 20 000 позиций на лист")
		}
	}
	if len(src.Items) == 0 {
		note(info.Header, "error", "empty", "Нет строк данных после заголовка")
	}
	return src, nil
}
