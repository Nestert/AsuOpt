package api

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"

	eng "github.com/Nestert/AsuOpt/backend-go/internal/engineering"
)

// Export always starts with the last accepted template. No files or database
// rows are mutated. Newly created records have no authoritative template row.
func (a *workspace) exportBook() (any, error) {
	if a.user.Role != "admin" {
		return nil, forbidden()
	}
	kind := a.request.URL.Query().Get("kind")
	switch kind {
	case "list-kip", "list-zra", "kip", "zra", "p7", "signals":
	default:
		return nil, invalid()
	}
	books, err := a.loadBooks()
	if err != nil {
		return nil, err
	}
	saved, ok := books[kind]
	if !ok {
		return nil, missing("Шаблон ещё не загружен в этот проект")
	}
	var raw []byte
	if err := a.QueryRow("SELECT original FROM workbook_sources WHERE project_id=? AND profile=?", a.project, kind).Scan(&raw); err != nil {
		return nil, err
	}
	if digest(raw) != saved.checksum {
		return nil, conflict("Контрольная сумма сохранённой книги не совпадает")
	}
	template, err := eng.ReadBook(raw)
	if err != nil || findSheet(template, saved.src.Info.Sheet) == nil {
		return nil, conflict("Не удалось прочитать исходную книгу")
	}
	live, err := a.loadBookLive()
	if err != nil {
		return nil, err
	}
	model := books.model(newWorkbookReport())
	changes := workbookPatches(template, saved.src, model, live)
	data, err := eng.PatchBook(raw, changes)
	if err != nil {
		return nil, conflict("Не удалось заполнить шаблон. " + err.Error())
	}
	return download{fmt.Sprintf("AsuOpt-%d-%s.xlsx", a.project, kind), xlsxType, data}, nil
}

type workbookEdits map[string]map[string]string

var workbookTagLine = regexp.MustCompile(`[^\r\n]+`)

// Compare against the imported model first. Its normalized values and defaults
// can legitimately differ from the template (blank cells, spaces, case, etc.).
func (edits workbookEdits) set(s *eng.Sheet, row, col int, baseline, value string) {
	if s == nil || col <= 0 || value == baseline || value == xlText(s.Rows[row], col) {
		return
	}
	ref := xlCol(col) + strconv.Itoa(row)
	if s.Formulas[ref] {
		return
	}
	if edits[s.Name] == nil {
		edits[s.Name] = map[string]string{}
	}
	edits[s.Name][ref] = value
}

func workbookPatches(template *eng.Book, src *bookSource, model *workbookModel, live *bookLive) map[string]map[string]string {
	edits := workbookEdits{}
	if src.P7 != nil {
		edits.p7(template, src.P7, model, live)
		return edits
	}
	sheet := findSheet(template, src.Info.Sheet)
	if sheet == nil {
		return edits
	}
	for _, it := range src.Items {
		row := live.refs[it.Tag]
		baseline := model.refs[it.Tag].item.Values
		if src.Info.Kind == "signals" {
			row = live.signals[universalKey(it)]
			baseline = it.Values
		}
		if row == nil {
			continue
		}
		for field, col := range src.Info.Mapping {
			key := field
			if field == "signalType" {
				key = "type"
			}
			if _, exists := row[key]; !exists || col <= 0 {
				continue
			}
			before, after := baseline[field], bookText(row, key)
			if before == after {
				continue
			}
			if field == "posDesignation" && len(it.Aliases) > 0 {
				// Keep the user's primary selection in its original position. The other
				// lines describe separate components, not a combined device name.
				after = workbookTagLine.ReplaceAllStringFunc(xlText(sheet.Rows[it.Row], col), func(line string) string {
					if strings.TrimSpace(line) == it.Tag {
						return after
					}
					return line
				})
			}
			edits.set(sheet, it.Row, col, before, after)
		}
	}
	return edits
}

// Only input cells have a stable representation in P7. Per-loop overrides
// belong to the project's signal register, never to the calculated spill range.
func (edits workbookEdits) p7(template *eng.Book, p *eng.P7, model *workbookModel, live *bookLive) {
	equipment := findSheet(template, "Оборудование")
	groups := findSheet(template, "Группы сигналов")
	cabinets := map[string]string{}
	mixed := map[string]bool{}
	for o := range model.loops {
		loop := live.loops[o]
		cabinet := bookText(loop, "cabinet")
		prev, seen := cabinets[o.tag]
		if bookText(loop, "quantity") != "1" || loop["cabinet"] == nil || seen && cabinet != prev {
			mixed[o.tag] = true
		}
		cabinets[o.tag] = cabinet
	}
	for _, e := range p.Equipment {
		row := live.refs[e.Tag]
		if row == nil {
			continue
		}
		ref := model.refs[e.Tag]
		for key, col := range map[string]int{"systemCode": 1, "posDesignation": 6, "description": 8, "deviceType": 9} {
			// When a matching register owns the device type, P7's category is
			// independent of that type. Never replace it with an instrument model.
			if key == "deviceType" && ref.source != "p7" {
				continue
			}
			if _, ok := row[key]; ok {
				edits.set(equipment, e.Row, col, ref.item.Values[key], bookText(row, key))
			}
		}
		if cabinet, ok := cabinets[e.Tag]; ok && !mixed[e.Tag] {
			edits.set(equipment, e.Row, 11, e.Cabinet, cabinet)
		}
	}
	for _, d := range p.Definitions {
		key := definitionKey(d)
		row := live.signals[key]
		if row == nil {
			continue
		}
		baseline := model.signals[key]
		if name := bookText(row, "name"); name != "" && name != baseline.name {
			// Project names include a group prefix and a component/suffix for uniqueness.
			name = strings.TrimPrefix(name, d.Group+" · ")
			if d.Component != "" || d.Suffix != "" {
				name = strings.TrimSuffix(name, " ["+strings.TrimSpace(d.Component+" "+d.Suffix)+"]")
			}
			edits.set(groups, d.Row, 2, d.Name, name)
		}
		edits.set(groups, d.Row, 3, baseline.typ, bookText(row, "type"))
		edits.set(groups, d.Row, 16, baseline.description, bookText(row, "description"))
	}
}
