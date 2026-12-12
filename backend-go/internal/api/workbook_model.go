package api

import (
	"fmt"
	"maps"
	"slices"
	"strings"

	eng "github.com/Nestert/AsuOpt/backend-go/internal/engineering"
)

// A source is a snapshot, never a second editable register. Bindings link its
// business keys to live project IDs even when an engineer changes a designation.
type savedBook struct {
	src                *bookSource
	filename, checksum string
	raw                []byte // populated only for replacements
}
type bookSet map[string]savedBook

type plannedRef struct {
	kind, source string
	item         sourceItem
}
type plannedSignal struct {
	name, typ, category, description, connection, voltage string
}
type occurrence struct{ tag, key string }
type workbookModel struct {
	refs    map[string]plannedRef
	signals map[string]plannedSignal
	loops   map[occurrence]eng.Signal
}
type workbookReport struct {
	Templates   []record      `json:"templates"`
	Token       string        `json:"token"`
	Files       []bookInfo    `json:"files"`
	Sources     []record      `json:"sources"`
	Problems    []eng.Problem `json:"problems"`
	Matches     []record      `json:"matches"`
	Equipment   []record      `json:"equipment"`
	Signals     []record      `json:"signals"`
	Groups      int           `json:"groups"`
	Definitions int           `json:"definitions"`
	Reserve     int           `json:"reserve"`
	Cabinets    []eng.Cabinet `json:"cabinets"`
	Changes     []bookChange  `json:"changes"`
	History     []record      `json:"history"`
	Applied     bool          `json:"applied"`
}
type bookChange struct {
	Key       string   `json:"key"`
	Tag       string   `json:"tag"`
	Status    string   `json:"status"`
	Details   []string `json:"details"`
	Documents []string `json:"documents"`
	Loops     int      `json:"loops"`
}

func (r *workbookReport) problem(level, code, msg string) {
	r.Problems = append(r.Problems, eng.Problem{Level: level, Code: code, Message: msg})
}
func definitionKey(d eng.Definition) string {
	return encodeJSON([]string{"p7", d.Group, d.Type, d.Component, d.Suffix})
}
func universalKey(it sourceItem) string {
	return encodeJSON([]string{"signals", xlKey(it.Tag), it.Values["signalType"]})
}
func newWorkbookReport() *workbookReport {
	return &workbookReport{Files: []bookInfo{}, Sources: []record{}, Problems: []eng.Problem{}, Matches: []record{}, Equipment: []record{}, Signals: []record{}, Changes: []bookChange{}, History: []record{}, Cabinets: []eng.Cabinet{}, Reserve: 20}
}

func (books bookSet) model(out *workbookReport) *workbookModel {
	out.Templates = []record{}
	m := &workbookModel{map[string]plannedRef{}, map[string]plannedSignal{}, map[occurrence]eng.Signal{}}
	equipment := map[string]eng.Equipment{}
	byComponent := map[string][]eng.Signal{}
	if b, ok := books["p7"]; ok {
		p := b.src.P7
		out.Reserve = p.Reserve
		out.Problems = append(out.Problems, p.Problems...)
		for _, e := range p.Equipment {
			equipment[e.Tag] = e
			kind := e.Category
			if kind == "" {
				kind = "Оборудование"
			}
			values := map[string]string{"posDesignation": e.Tag, "deviceType": kind, "description": e.Name, "systemCode": e.Department, "parentSystem": e.Parent}
			m.refs[e.Tag] = plannedRef{"", "p7", sourceItem{Row: e.Row, Tag: e.Tag, Values: values}}
			out.Equipment = append(out.Equipment, record{"row": e.Row, "tag": e.Tag, "area": e.Area, "parent": e.Parent, "category": kind, "group": e.Group, "status": e.Status, "name": e.Name})
		}
		byRow := map[int]string{}
		groups := map[string]bool{}
		for _, d := range p.Definitions {
			out.Templates = append(out.Templates, record{
				"row": d.Row, "group": d.Group, "name": d.Name, "type": d.Type, "component": d.Component, "suffix": d.Suffix,
				"template": d.Template, "unit": d.Unit, "basis": d.Basis, "description": d.Description,
			})
			key := definitionKey(d)
			if _, exists := m.signals[key]; exists {
				out.problem("error", "definition", fmt.Sprintf("Группа %s, строка %d. Повтор компонента, типа и суффикса.", d.Group, d.Row))
			}
			groups[d.Group] = true
			byRow[d.Row] = key
			label := d.Group + " · " + d.Name
			if d.Component != "" || d.Suffix != "" {
				label += " [" + strings.TrimSpace(d.Component+" "+d.Suffix) + "]"
			}
			m.signals[key] = plannedSignal{label, d.Type, d.Group, d.Description, "", ""}
		}
		out.Groups = len(groups)
		for _, s := range p.Signals {
			m.loops[occurrence{s.Owner, byRow[s.DefinitionRow]}] = s
			byComponent[s.Component] = append(byComponent[s.Component], s)
			out.Signals = append(out.Signals, record{"row": s.Row, "owner": s.Owner, "component": s.Component, "electrical": s.Electrical, "variable": s.Variable, "type": s.Type, "cabinet": s.Cabinet, "group": s.Group, "name": s.Name})
		}
	}
	claimed := map[string]string{}
	for _, profile := range slices.Sorted(maps.Keys(books)) {
		b := books[profile]
		src := b.src
		n := len(src.Items)
		if src.P7 != nil {
			n = len(src.P7.Equipment)
		}
		out.Sources = append(out.Sources, record{"kind": profile, "name": b.filename, "rows": n})
		out.Problems = append(out.Problems, src.Problems...)
		for _, it := range src.Items {
			kind := src.Info.baseKind()
			if kind == "signals" {
				v := it.Values
				m.signals[universalKey(it)] = plannedSignal{it.Tag, v["signalType"], v["category"], v["description"], v["connectionType"], v["voltage"]}
				continue
			}
			owners, rows := []string{}, []int{}
			found := 0
			for _, tag := range append([]string{it.Tag}, it.Aliases...) {
				if prev := claimed[xlKey(tag)]; prev != "" {
					out.problem("error", "overlap", "Тэг "+tag+" есть в двух перечнях. Проверьте состав файлов.")
				}
				claimed[xlKey(tag)] = profile
				if e, ok := equipment[tag]; ok {
					found = e.Row
					if tag != it.Tag {
						out.problem("warning", "component_choice", "Тэг "+tag+" связан с оборудованием П7. Проверьте выбор основной позиции "+it.Tag+".")
					}
				}
				for _, s := range byComponent[tag] {
					rows = append(rows, s.Row)
					if !slices.Contains(owners, s.Owner) {
						owners = append(owners, s.Owner)
					}
				}
			}
			match := "Нет П7"
			if len(equipment) > 0 {
				switch {
				case found != 0:
					match = "По оборудованию"
				case len(rows) > 0:
					match = "Только компонент"
				default:
					match = "Нет совпадения"
				}
			}
			out.Matches = append(out.Matches, record{"kind": profile, "row": it.Row, "tag": it.Tag, "aliases": append([]string{}, it.Aliases...), "match": match, "owners": owners, "equipment": found, "signals": rows, "extra": it.Extra})
			// The instrument list supplies device attributes. P7 owns functional group and loop membership.
			if p, ok := m.refs[it.Tag]; ok && p.source == "p7" {
				v := maps.Clone(p.item.Values)
				maps.Copy(v, it.Values)
				it.Values = v
				cat := equipment[it.Tag].Category
				if (cat == "КИП" && kind == "zra") || (cat == "ЗРА" && kind == "kip") {
					out.problem("error", "category", "В книгах различается вид оборудования "+it.Tag)
				}
			}
			if it.Values["parentSystem"] == it.Tag {
				it.Values["parentSystem"] = ""
			}
			m.refs[it.Tag] = plannedRef{kind, profile, it}
		}
	}
	out.Definitions = len(m.signals)
	return m
}

func (m *workbookModel) generated() []eng.Signal {
	result := make([]eng.Signal, 0, len(m.loops))
	for _, s := range m.loops {
		result = append(result, s)
	}
	return result
}
