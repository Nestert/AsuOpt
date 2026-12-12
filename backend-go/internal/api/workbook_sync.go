package api

import (
	"fmt"
	eng "github.com/Nestert/AsuOpt/backend-go/internal/engineering"
	"maps"
	"slices"
	"strings"
)

type importSync struct {
	a             *workspace
	old, next     *workbookModel
	live          *bookLive
	out           *workbookReport
	apply         bool
	accept        map[string]bool
	touched       map[int64]record
	refs, signals map[string]int64
	renamed       map[string]string
	from          map[string]string
	pending       map[string]string
	managed       map[occurrence]bool
}

func (s *importSync) change(key, tag, status string, details []string, id int64) bool {
	s.out.Changes = append(s.out.Changes, bookChange{key, tag, status, details, append([]string{}, s.live.docs[id]...), s.live.loopCount[id]})
	return s.apply && (status == "new" || s.accept[key] && status != "missing")
}
func (s *importSync) remember(id int64) error {
	if _, ok := s.touched[id]; ok {
		return nil
	}
	before, e := s.snapshot(id)
	if e == nil {
		s.touched[id] = before
	}
	return e
}
func (s *importSync) snapshot(id int64) (record, error) {
	row, e := s.a.detail(int(id))
	if e != nil {
		return nil, e
	}
	row["loops"], e = s.a.records("SELECT * FROM signal_loops WHERE project_id=? AND reference_id=? ORDER BY signal_id,ordinal", s.a.project, id)
	return row, e
}
func (s *importSync) run() error {
	s.touched = map[int64]record{}
	s.refs = map[string]int64{}
	s.signals = map[string]int64{}
	s.renamed = map[string]string{}
	s.from = map[string]string{}
	if e := s.syncRefs(); e != nil {
		return e
	}
	if e := s.syncDefinitions(); e != nil {
		return e
	}
	if e := s.syncLoops(); e != nil {
		return e
	}
	for _, id := range slices.Sorted(maps.Keys(s.touched)) {
		if s.touched[id] != nil {
			if _, e := s.a.Exec("UPDATE device_references SET revision=revision+1,updatedAt=? WHERE id=? AND project_id=?", nowSQL(), id, s.a.project); e != nil {
				return e
			}
		}
		after, e := s.snapshot(id)
		if e != nil {
			return e
		}
		if _, e = s.a.Exec("INSERT INTO device_history(project_id,reference_id,actor,before_data,after_data) VALUES(?,?,?,?,?)", s.a.project, id, s.a.user.ID, encodeJSON(s.touched[id]), encodeJSON(after)); e != nil {
			return e
		}
	}
	return nil
}
func refFingerprint(p plannedRef) string {
	v := p.item.Values
	if v["description"] == "" {
		return ""
	}
	return encodeJSON([]string{p.source, v["parentSystem"], v["deviceType"], v["description"]})
}
func (s *importSync) syncRefs() error {
	// Suggest a rename only for a unique, unchanged identity on both sides.
	gone, incoming := map[string][]string{}, map[string]int{}
	for tag, p := range s.old.refs {
		if _, ok := s.next.refs[tag]; !ok {
			f := refFingerprint(p)
			gone[f] = append(gone[f], tag)
		}
	}
	for tag, p := range s.next.refs {
		if _, ok := s.old.refs[tag]; !ok {
			incoming[refFingerprint(p)]++
		}
	}
	candidates := map[string]bool{}
	for _, tag := range slices.Sorted(maps.Keys(s.next.refs)) {
		p := s.next.refs[tag]
		current := s.live.refs[tag]
		oldTag := tag
		if f := refFingerprint(p); f != "" && current == nil && len(gone[f]) == 1 && incoming[f] == 1 {
			oldTag = gone[f][0]
			current = s.live.refs[oldTag]
		}
		if from := s.pending[tag]; from != "" && current == nil && s.live.refs[from] != nil {
			if _, present := s.next.refs[from]; !present {
				oldTag = from
				current = s.live.refs[from]
			}
		}
		prev, known := s.old.refs[oldTag]
		id, _ := current["id"].(int64)
		if current != nil && bookText(current, "subKind") != "" && p.kind != "" && current["subKind"] != p.kind {
			s.out.problem("error", "conflict", "Для "+tag+" в проекте указан другой вид устройства")
			continue
		}
		state := "update"
		var details []string
		if current == nil {
			state = "new"
			details = []string{p.item.Values["deviceType"], p.item.Values["description"]}
		} else {
			if p.kind != "" && current["subKind"] == nil {
				details = append(details, "Добавить карточку "+map[string]string{"kip": "КИП", "zra": "ЗРА"}[p.kind])
			}
			labels := map[string]string{}
			for _, f := range csvFields(p.kind) {
				labels[f.key] = f.header
			}
			for _, key := range slices.Sorted(maps.Keys(p.item.Values)) {
				value := p.item.Values[key]
				actual := bookText(current, key)
				if key == "exVersion" && p.kind != "" && current["subID"] != nil && bookText(current, "subExVersion") != actual && bookText(current, "subExVersion") != value {
					state = "conflict"
					details = append(details, "Ex в карточке · «"+bookText(current, "subExVersion")+"» → «"+value+"»")
				}
				if actual == value {
					continue
				}
				if !known || prev.item.Values[key] != actual {
					state = "conflict"
				}
				name := labels[key]
				if name == "" {
					name = key
				}
				details = append(details, name+" · «"+actual+"» → «"+value+"»")
			}
			if known && (encodeJSON(prev.item.Extra) != encodeJSON(p.item.Extra) || !slices.Equal(prev.item.Aliases, p.item.Aliases)) {
				details = append(details, "Изменились дополнительные колонки или составные тэги исходника")
			}
			if oldTag != tag {
				state = "rename"
				s.renamed[oldTag] = tag
				s.from[tag] = oldTag
				candidates[oldTag] = true
				details = append(details, "Возможная смена тэга "+oldTag+" → "+tag)
			}
			if current["sourceTag"] != nil && current["sourceTag"] != oldTag {
				s.out.problem("error", "binding", "У "+tag+" уже есть другая привязка источника")
				continue
			}
		}
		write := false
		if len(details) > 0 {
			write = s.change("ref:"+tag, tag, state, details, id)
		}
		s.refs[tag] = id
		if !s.apply {
			continue
		}
		if oldTag != tag && !write {
			s.refs[tag] = 0
			continue
		}
		if write {
			var e error
			id, e = s.upsertRef(p, current)
			if e != nil {
				return e
			}
			if oldTag != tag {
				if _, e = s.a.Exec("UPDATE workbook_refs SET tag=? WHERE project_id=? AND reference_id=?", tag, s.a.project, id); e != nil {
					return e
				}
			}
		}
		if id > 0 {
			if _, e := s.a.Exec("INSERT INTO workbook_refs(project_id,tag,reference_id) VALUES(?,?,?) ON CONFLICT(project_id,tag) DO NOTHING", s.a.project, tag, id); e != nil {
				return e
			}
			s.refs[tag] = id
		}
	}
	for _, tag := range slices.Sorted(maps.Keys(s.old.refs)) {
		if _, ok := s.next.refs[tag]; !ok && !candidates[tag] {
			id, _ := s.live.refs[tag]["id"].(int64)
			s.change("missing:"+tag, tag, "missing", []string{"Позиция исчезла из исходника. Карточка и история останутся в проекте."}, id)
		}
	}
	return nil
}

func (s *importSync) upsertRef(p plannedRef, current record) (int64, error) {
	stamp := nowSQL()
	base := record{"updatedAt": stamp}
	sub := record{"updatedAt": stamp}
	for key, value := range p.item.Values {
		var v any = value
		if value == "" {
			v = nil
		}
		switch key {
		case "posDesignation", "deviceType", "description", "systemCode", "parentSystem", "plcType":
			base[key] = v
		case "exVersion":
			base[key] = v
			sub[key] = v
		default:
			sub[key] = v
		}
	}
	id, _ := current["id"].(int64)
	a := s.a
	var err error
	if id == 0 {
		base["createdAt"] = stamp
		base["project_id"] = a.project
		id, err = insertReferenceFields(a.Tx, a.request, "device_references", base)
		s.touched[id] = nil
	} else {
		if err = s.remember(id); err == nil {
			err = a.update("device_references", base, int(id))
		}
	}
	if err != nil || p.kind == "" {
		return id, err
	}
	if subID, ok := current["subID"].(int64); ok {
		err = a.update(p.kind+"s", sub, int(subID))
	} else {
		sub["createdAt"] = stamp
		sub["deviceReferenceId"] = id
		sub["project_id"] = a.project
		_, err = insertReferenceFields(a.Tx, a.request, p.kind+"s", sub)
	}
	return id, err
}

func (v plannedSignal) values() record {
	return record{"name": v.name, "type": v.typ, "category": v.category, "description": v.description, "connectionType": v.connection, "voltage": v.voltage}
}
func (s *importSync) syncDefinitions() error {
	a := s.a
	for _, key := range slices.Sorted(maps.Keys(s.next.signals)) {
		v := s.next.signals[key]
		row := s.live.signals[key]
		if row == nil {
			row = s.live.byName[sigName(v.name, v.typ)]
		}
		id, _ := row["id"].(int64)
		s.signals[key] = id
		if id == 0 {
			if !s.change("signal:"+key, v.name, "new", []string{"Определение " + v.typ}, 0) {
				continue
			}
			var e error
			id, e = a.insertProjectSignal(v.values())
			if e != nil {
				return e
			}
		} else {
			if existing := bookText(row, "sourceKey"); existing != "" && existing != key {
				s.out.problem("error", "signal_collision", "Другое определение с тем же именем «"+v.name+"»")
				continue
			}
			var details []string
			status := "update"
			prev := s.old.signals[key].values()
			for _, k := range []string{"name", "type", "category", "description", "connectionType", "voltage"} {
				val := bookText(v.values(), k)
				if bookText(row, k) != val {
					if bookText(row, k) != bookText(prev, k) {
						status = "conflict"
					}
					details = append(details, k+" · «"+bookText(row, k)+"» → «"+val+"»")
				}
			}
			if len(details) > 0 && s.change("signal:"+key, v.name, status, details, 0) {
				var shared int
				if e := a.QueryRow("SELECT count(*) FROM project_signals WHERE signal_id=? AND project_id<>?", id, a.project).Scan(&shared); e != nil {
					return e
				}
				if shared > 0 {
					return conflict("Общее определение нельзя изменить через импорт. Создайте отдельное имя в проекте.")
				}
				if _, e := a.Exec("UPDATE signals SET name=?,type=?,category=?,description=?,connectionType=?,voltage=?,updatedAt=? WHERE id=?", v.name, v.typ, v.category, v.description, v.connection, v.voltage, nowSQL(), id); e != nil {
					return e
				}
			} else if s.apply && bookText(row, "type") != v.typ {
				return conflict("Согласуйте тип сигнала " + v.name + " перед назначением.")
			}
		}
		if s.apply {
			if _, e := a.Exec("INSERT INTO workbook_signals VALUES(?,?,?) ON CONFLICT(project_id,key) DO NOTHING", a.project, key, id); e != nil {
				return e
			}
			s.signals[key] = id
		}
	}
	return nil
}

func loopDefaults(v eng.Signal) record {
	nature := "physical"
	if v.Type == "NET" {
		nature = "network"
	} else if v.Type == "VAR" {
		nature = "logical"
	}
	return record{"nature": nature, "tag": v.Electrical, "variable": v.Variable, "cabinet": v.Cabinet, "interface": v.Interface}
}
func sortedOccurrences[V any](items map[occurrence]V) []occurrence {
	return slices.SortedFunc(maps.Keys(items), func(x, y occurrence) int {
		if x.tag != y.tag {
			return strings.Compare(x.tag, y.tag)
		}
		return strings.Compare(x.key, y.key)
	})
}
func (s *importSync) syncLoops() error {
	a := s.a
	counts := map[string]int{}
	for _, v := range s.next.loops {
		for _, key := range []string{"tag", "variable"} {
			if value := bookText(loopDefaults(v), key); value != "" {
				counts[key+":"+strings.ToUpper(value)]++
			}
		}
	}
	for _, o := range sortedOccurrences(s.next.loops) {
		v := s.next.loops[o]
		desired := loopDefaults(v)
		previous := o
		if from := s.from[o.tag]; from != "" {
			previous.tag = from
		}
		old := s.live.loops[previous]
		if old == nil {
			old = s.live.pairs[[2]int64{s.refs[o.tag], s.signals[o.key]}]
		}
		prior := loopDefaults(s.old.loops[previous])
		for _, key := range []string{"tag", "variable"} {
			value := bookText(desired, key)
			if value == "" {
				continue
			}
			k := key + ":" + strings.ToUpper(value)
			owner, taken := s.live.taken[k]
			if counts[k] > 1 || taken && owner != previous && !strings.EqualFold(bookText(old, key), value) {
				// Never write colliding identifiers. Leave both source values in the
				// reconciliation view so an engineer can resolve them individually.
				if counts[k] == 1 {
					s.out.problem("warning", "occupied", "В проекте занят тэг "+value+" для "+o.tag)
				}
				desired[key] = bookText(old, key)
			}
		}
		rid, _ := s.live.refs[previous.tag]["id"].(int64)
		label := o.tag + " · " + v.Name
		state := "update"
		var details []string
		if old == nil {
			state = "new"
			if s.managed[previous] {
				state = "conflict"
			}
			details = []string{"Назначение " + v.Type + " · " + v.Component + " · " + v.Electrical}
		} else {
			for _, key := range []string{"nature", "tag", "variable", "cabinet", "interface"} {
				before, after := bookText(old, key), bookText(desired, key)
				if before != after {
					if before != bookText(prior, key) {
						state = "conflict"
					}
					details = append(details, key+" · «"+before+"» → «"+after+"»")
				}
			}
		}
		if len(details) == 0 || !s.change("loop:"+encodeJSON([]string{o.tag, o.key}), label, state, details, rid) {
			continue
		}
		id, sid := s.refs[o.tag], s.signals[o.key]
		if id == 0 || sid == 0 {
			if s.from[o.tag] != "" && s.accept["loop:"+encodeJSON([]string{o.tag, o.key})] {
				return conflict("Сначала подтвердите переименование " + o.tag)
			}
			continue
		}
		if e := s.remember(id); e != nil {
			return e
		}
		if old == nil {
			res, e := a.Exec("INSERT INTO assignments(project_id,reference_id,signal_id,quantity) VALUES(?,?,?,1) ON CONFLICT(reference_id,signal_id) DO NOTHING", a.project, id, sid)
			if e != nil {
				return e
			}
			if n, _ := res.RowsAffected(); n == 0 {
				return conflict("У позиции уже есть ручное назначение. Проверьте " + label)
			}
		} else {
			if old["quantity"] != int64(1) {
				return conflict("Изменилось количество назначений " + label)
			}
			if bookText(desired, "cabinet") != bookText(old, "cabinet") && (bookText(old, "channel") != "" || bookText(old, "terminal") != "") {
				return conflict("Сначала проверьте занятый канал и клемму " + label)
			}
		}
		_, e := a.Exec(`INSERT INTO signal_loops(project_id,reference_id,signal_id,ordinal,nature,tag,variable,cabinet,interface)
  VALUES(?,?,?,1,?,?,?,?,?) ON CONFLICT(reference_id,signal_id,ordinal) DO UPDATE SET
  nature=excluded.nature,tag=excluded.tag,variable=excluded.variable,cabinet=excluded.cabinet,interface=excluded.interface`, a.project, id, sid, desired["nature"], desired["tag"], desired["variable"], desired["cabinet"], desired["interface"])
		if e != nil {
			return e
		}
		s.managed[o] = true
	}
	for _, o := range sortedOccurrences(s.live.loops) {
		if _, exists := s.next.loops[o]; exists {
			continue
		}
		if renamed := s.renamed[o.tag]; renamed != "" {
			if _, exists := s.next.loops[occurrence{renamed, o.key}]; exists {
				continue
			}
		}
		row := s.live.loops[o]
		// Only imported occurrences can be retired, never a user's own assignment.
		if !s.managed[o] {
			continue
		}
		id := row["rid"].(int64)
		label := o.tag + " · " + bookText(row, "tag")
		if !s.change("remove:"+encodeJSON([]string{o.tag, o.key}), label, "removedSignal", []string{fmt.Sprintf("В новой ревизии нет сигнала %s. Снять назначение и удалить его паспорт.", bookText(row, "variable"))}, id) {
			continue
		}
		if row["quantity"] != int64(1) {
			return conflict("Нельзя снять изменённое назначение " + label)
		}
		if e := s.remember(id); e != nil {
			return e
		}
		for _, table := range []string{"signal_loops", "assignments"} {
			if _, e := a.Exec("DELETE FROM "+table+" WHERE project_id=? AND reference_id=? AND signal_id=?", a.project, id, row["sid"]); e != nil {
				return e
			}
		}
		delete(s.managed, o)
	}
	if s.apply {
		for o := range maps.Clone(s.managed) {
			if renamed := s.renamed[o.tag]; renamed != "" && s.refs[renamed] > 0 {
				delete(s.managed, o)
				s.managed[occurrence{renamed, o.key}] = true
			}
		}
	}
	return nil
}
