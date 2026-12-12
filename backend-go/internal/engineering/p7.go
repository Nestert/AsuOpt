package engineering

import (
	"fmt"
	"sort"
	"strings"
)

const (
	p7Equipment = "Оборудование"
	p7Groups    = "Группы сигналов"
	p7Signals   = "Сигналы (авто)"
	p7Summary   = "Сводка IO (авто)"
	maxP7Rows   = 20000
	maxP7Text   = 32 << 20
	maxP7Tag    = 1024
)

// Excel uses TRIM(SUBSTITUTE(value, CHAR(160), " ")). Preserve embedded
// line breaks, which are meaningful in descriptions and source notes.
func p7Text(s string) string {
	s = strings.Trim(strings.ReplaceAll(s, "\u00a0", " "), " ")
	if !strings.Contains(s, "  ") {
		return s
	}
	return strings.Join(strings.FieldsFunc(s, func(r rune) bool { return r == ' ' }), " ")
}

type p7Row []string

func (r p7Row) get(col byte) string {
	i := int(col - 'A')
	if i >= len(r) {
		return ""
	}
	return p7Text(r[i])
}

func p7Rows(sheet *Sheet, start int) []int {
	rows := make([]int, 0, len(sheet.Rows))
	for i := range sheet.Rows {
		if i >= start {
			rows = append(rows, i)
		}
	}
	sort.Ints(rows)
	return rows
}

func p7Warning(sheet string, row int, code, msg string) Problem {
	return Problem{Level: "warning", Sheet: sheet, Row: row, Code: code, Message: msg}
}

// Reject shifted columns before they can change the meaning of a tag.
// Workbooks with abbreviated headers still use the P7 column positions.
func checkP7Layout(sheet *Sheet, expected map[string]byte) error {
	for i, raw := range sheet.Rows[1] {
		label := p7Text(raw)
		if col, ok := expected[label]; ok && i != int(col-'A') {
			return fmt.Errorf("%s: заголовок «%s» должен быть в столбце %c", sheet.Name, label, col)
		}
	}
	return nil
}

// ParseP7 builds from the two active input sheets. Calculated sheets serve
// only as cross-checks. Their cached values never override the model.
func ParseP7(book *Book) (*P7, error) {
	sheets := map[string]*Sheet{}
	if book != nil {
		for _, s := range book.Sheets {
			if s == nil {
				continue
			}
			if sheets[s.Name] != nil {
				return nil, fmt.Errorf("повтор листа %q", s.Name)
			}
			sheets[s.Name] = s
		}
	}
	equipment, groups := sheets[p7Equipment], sheets[p7Groups]
	if equipment == nil || groups == nil {
		return nil, fmt.Errorf("для П7 нужны листы «%s» и «%s»", p7Equipment, p7Groups)
	}
	for _, name := range []string{p7Equipment, p7Groups, p7Signals, p7Summary} {
		if s := sheets[name]; s != nil {
			headers := 1
			if name == p7Summary {
				headers = 4 // Three headers and the total.
			}
			if len(s.Rows) > maxP7Rows+headers {
				return nil, fmt.Errorf("%s: больше %d строк данных", name, maxP7Rows)
			}
		}
	}
	if err := checkP7Layout(equipment, map[string]byte{
		"Отд.": 'A', "Поз. СЦА": 'D', "Код обор. П7": 'E', "Полный код (П7)": 'F',
		"Наименование": 'H', "Категория": 'I', "Группа сигналов": 'J', "Шкаф ПЛК / ввода": 'K', "Шкаф MCC (П7)": 'L',
		"Статус": 'U', "DI": 'V', "DO": 'W', "AI": 'X', "AO": 'Y', "NET": 'Z',
	}); err != nil {
		return nil, err
	}
	if err := checkP7Layout(groups, map[string]byte{
		"Код группы": 'A', "Наименование / сигнал": 'B', "Применение / тип": 'C',
		"Компонент (П7 Табл. 7 / 4)": 'D', "Суффикс (П7 Табл. 9)": 'E', "Шаблон эл. тега": 'F',
		"Ед.": 'G', "Основание": 'H', "Описание": 'P', "Примечание": 'Q',
	}); err != nil {
		return nil, err
	}
	p := &P7{Reserve: 20}
	tags := map[string]string{}
	for _, i := range p7Rows(equipment, 2) {
		r := p7Row(equipment.Rows[i])
		e := Equipment{
			Row: i, Department: r.get('A'), Area: r.get('B'),
			Code: r.get('E'), Tag: r.get('F'), Name: r.get('H'), Category: r.get('I'),
			Group: r.get('J'), Cabinet: r.get('K'), MCC: r.get('L'), Status: r.get('U'),
		}
		// Formula B preserves the original nonblank position, including spaces.
		if r.get('D') != "" {
			e.Position = r[3]
		}
		if e.Tag == "" {
			if e.Name != "" || e.Group != "" {
				return nil, fmt.Errorf("%s!F%d: не указан полный код", p7Equipment, i)
			}
			continue
		}
		key := strings.ToUpper(e.Tag)
		if len(e.Tag) > maxP7Tag {
			return nil, fmt.Errorf("%s!F%d: слишком длинный код", p7Equipment, i)
		}
		if tags[key] != "" {
			return nil, fmt.Errorf("%s!F%d: повтор кода оборудования %s", p7Equipment, i, e.Tag)
		}
		tags[key] = e.Tag
		p.Equipment = append(p.Equipment, e)
	}
	for i, e := range p.Equipment {
		// The nearest existing prefix may be below the child on the sheet.
		for prefix := strings.ToUpper(e.Tag); ; {
			d := strings.LastIndexByte(prefix, '-')
			if d <= 0 {
				break
			}
			prefix = prefix[:d]
			if parent := tags[prefix]; parent != "" {
				p.Equipment[i].Parent = parent
				break
			}
		}
	}
	for _, i := range p7Rows(groups, 2) {
		r := p7Row(groups.Rows[i])
		typ := strings.ToUpper(r.get('C'))
		if _, ok := p7Types[typ]; !ok {
			continue
		}
		d := Definition{
			Row: i, Group: r.get('A'), Name: r.get('B'), Type: typ, Component: r.get('D'),
			Suffix: r.get('E'), Template: r.get('F'), Unit: r.get('G'), Basis: r.get('H'),
			Description: r.get('P'), Note: r.get('Q'),
		}
		if d.Group == "" {
			return nil, fmt.Errorf("%s!A%d: не указана группа", p7Groups, i)
		}
		p.Definitions = append(p.Definitions, d)
	}
	if len(p.Equipment) == 0 || len(p.Definitions) == 0 {
		return nil, fmt.Errorf("П7 не содержит оборудования или определений сигналов")
	}
	p.Signals, p.Problems = Generate(p.Equipment, p.Definitions)
	for _, pr := range p.Problems {
		if pr.Level == "error" {
			return nil, fmt.Errorf("%s, строка %d: %s", pr.Sheet, pr.Row, pr.Message)
		}
	}
	p.checkEquipmentCounts(equipment)
	p.checkSignalCache(sheets[p7Signals])
	p.checkSummary(sheets[p7Summary])
	return p, nil
}

// The order matches equipment columns V:Z and summary columns E:H.
var p7Types = map[string]int{"DI": 0, "DO": 1, "AI": 2, "AO": 3, "NET": 4, "VAR": 5}

// Generate follows the equipment and definition order of the P7 spill
// formula. Two owners can intentionally refer to the same tag.
func Generate(eq []Equipment, defs []Definition) ([]Signal, []Problem) {
	byGroup := map[string][]Definition{}
	var problems []Problem
	for _, d := range defs {
		if _, ok := p7Types[d.Type]; !ok {
			continue
		}
		if d.Template == "" {
			problems = append(problems, p7Warning(p7Groups, d.Row, "missing_template", "Отсутствует шаблон электрического тега"))
		}
		key := strings.ToUpper(d.Group)
		byGroup[key] = append(byGroup[key], d)
	}
	var signals []Signal
	textBudget := maxP7Text
	electrical, variables := map[string]int{}, map[string]int{}
	for _, e := range eq {
		if e.Group == "" || e.Group == "—" || e.Group == "-" {
			continue
		}
		group := byGroup[strings.ToUpper(e.Group)]
		if len(group) == 0 {
			problems = append(problems, p7Warning(p7Equipment, e.Row, "missing_group", fmt.Sprintf("%s: нет определений сигналов группы %s", e.Tag, e.Group)))
			continue
		}
		if len(group) > maxP7Rows-len(signals) {
			return nil, []Problem{{Level: "error", Sheet: p7Equipment, Row: e.Row, Code: "signal_limit", Message: fmt.Sprintf("Число сигналов превышает %d", maxP7Rows)}}
		}
		for _, d := range group {
			s, ok := p7Signal(e, d, len(signals)+2)
			if !ok {
				return nil, []Problem{{Level: "error", Sheet: p7Groups, Row: d.Row, Code: "invalid_tag", Message: "Слишком длинный тег или шаблон"}}
			}
			for _, v := range p7SignalValues(e, s) {
				textBudget -= len(v)
			}
			if textBudget < 0 {
				return nil, []Problem{{Level: "error", Sheet: p7Equipment, Row: e.Row, Code: "signal_limit", Message: "Текст рассчитанных сигналов превышает 32 МиБ"}}
			}
			first := 0
			for _, tag := range []struct {
				value string
				index map[string]int
			}{{s.Electrical, electrical}, {s.Variable, variables}} {
				if tag.value == "" {
					continue
				}
				key := strings.ToUpper(tag.value)
				if prev := tag.index[key]; prev != 0 {
					first = prev
				} else {
					tag.index[key] = s.Row
				}
			}
			if first != 0 {
				problems = append(problems, p7Warning(p7Signals, s.Row, "duplicate_tag", fmt.Sprintf("Повтор тега %s (строка %d), владельцы %s и %s", s.Electrical, first, signals[first-2].Owner, s.Owner)))
			}
			signals = append(signals, s)
		}
	}
	return signals, problems
}

func p7Signal(e Equipment, d Definition, row int) (Signal, bool) {
	_, tail, _ := strings.Cut(e.Tag, "-")
	base, segment, _ := strings.Cut(tail, "-")
	if tail == "" {
		base = e.Code
	}
	if len(e.Tag) > maxP7Tag || len(base) > maxP7Tag || len(e.Department) > maxP7Tag || len(d.Template) > maxP7Tag || len(d.Component) > maxP7Tag {
		return Signal{}, false
	}
	component := e.Tag
	if d.Component != "" && !strings.HasPrefix(d.Component, "<") {
		component = e.Department + "-" + base + "-" + d.Component
	}
	template := d.Template
	if segment == "" {
		template = strings.ReplaceAll(template, "_<КИП NN>", "")
	} else {
		chars := []rune(segment)
		segment = strings.ReplaceAll(string(chars[:min(99, len(chars))]), "-", "_")
		template = strings.ReplaceAll(template, "<КИП NN>", segment)
	}
	for _, sub := range [][2]string{{"<отд>", e.Department}, {"<обор>", base}} {
		if len(template)+strings.Count(template, sub[0])*(len(sub[1])-len(sub[0])) > maxP7Tag {
			return Signal{}, false
		}
		template = strings.ReplaceAll(template, sub[0], sub[1])
	}
	s := Signal{
		Row: row, DefinitionRow: d.Row, EquipmentRow: e.Row, Owner: e.Tag,
		Component: component, Electrical: template, Cabinet: e.Cabinet, Type: d.Type,
		Group: e.Group, Name: d.Name, Unit: d.Unit, Basis: d.Basis, Description: d.Description, Note: d.Note,
	}
	switch d.Type {
	case "NET":
		s.Interface = "Modbus TCP / Ethernet"
	case "VAR":
		s.Interface = "Расчёт в ПЛК"
	default:
		s.Interface = "Физ. (проводной)"
		s.Variable = d.Type + "_" + template
	}
	return s, len(s.Variable) <= maxP7Tag && len(component) <= maxP7Tag
}

func p7SignalValues(e Equipment, s Signal) [18]string {
	return [18]string{
		e.Department, e.Position, e.Code, s.Component, e.Name, s.Cabinet, e.MCC, s.Group,
		s.Electrical, s.Variable, s.Name, s.Type, s.Interface, s.Unit, s.Basis, s.Description, s.Note, s.Owner,
	}
}

// Summarize applies reserve and rounds up before sizing modules separately
// for each cabinet. NET and VAR never occupy physical channels.
func Summarize(signals []Signal, reserve int) []Cabinet {
	reserve = min(100, max(0, reserve))
	byName := map[string]*Cabinet{}
	for _, s := range signals {
		i, ok := p7Types[s.Type]
		if !ok || i == 5 || s.Cabinet == "" {
			continue
		}
		key := strings.ToUpper(s.Cabinet)
		c := byName[key]
		if c == nil {
			c = &Cabinet{Name: s.Cabinet}
			byName[key] = c
		}
		if i < 4 {
			c.IO[i]++
		}
		if strings.EqualFold(s.Basis, "Типовой (уточнить)") {
			c.Typical++
		}
	}
	cabinets := make([]Cabinet, 0, len(byName))
	for _, c := range byName {
		if c.IO == [4]int{} {
			continue
		}
		for i, capacity := range [4]int{20, 16, 8, 6} {
			c.Reserved[i] = (c.IO[i]*(100+reserve) + 99) / 100
			c.Modules[i] = (c.Reserved[i] + capacity - 1) / capacity
		}
		cabinets = append(cabinets, *c)
	}
	sort.Slice(cabinets, func(i, j int) bool { return strings.ToUpper(cabinets[i].Name) < strings.ToUpper(cabinets[j].Name) })
	return cabinets
}
