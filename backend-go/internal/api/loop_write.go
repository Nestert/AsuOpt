package api

import (
	"slices"
	"strings"
	"unicode"
)

type loopEdit struct {
	loopKey
	Revision int
	Values   map[string]*string
	Clear    bool
}

// Blocks deletion of any detailed occurrence, including a high ordinal
// separated from the previous detailed occurrence by unedited signals.
func (a *workspace) guardLoops(ref int) error {
	var invalidated int
	e := a.QueryRow(`SELECT EXISTS(SELECT 1 FROM signal_loops l LEFT JOIN assignments a
 ON a.project_id=l.project_id AND a.reference_id=l.reference_id AND a.signal_id=l.signal_id
 WHERE l.project_id=? AND l.reference_id=? AND (a.quantity IS NULL OR l.ordinal>a.quantity))`, a.project, ref).Scan(&invalidated)
	if e != nil {
		return e
	}
	if invalidated != 0 {
		return conflict("Сначала очистите паспорта удаляемых экземпляров сигналов")
	}
	return nil
}

func (a *workspace) copyLoops(target int64, refMap, signalMap map[any]int64) error {
	rows, e := a.records("SELECT * FROM signal_loops WHERE project_id=?", a.project)
	if e != nil {
		return e
	}
	for _, row := range rows {
		ref, signal := refMap[row["reference_id"]], signalMap[row["signal_id"]]
		if ref <= 0 || signal <= 0 {
			return invalid()
		}
		_, e = a.cloneRow("signal_loops", row, record{"project_id": target, "reference_id": ref, "signal_id": signal})
		if e != nil {
			return e
		}
	}
	return nil
}

func (a *workspace) saveLoop() (any, error) {
	var b loopEdit
	if a.decode(&b) != nil || b.Revision <= 0 || b.Clear == (len(b.Values) > 0) {
		return nil, invalid()
	}
	before, e := a.loopRow(b.loopKey)
	if e != nil {
		return nil, e
	}
	stale := conflict("Карточка или паспорт изменены. Откройте паспорт заново. Черновик остался на экране.")
	if before["revision"] != int64(b.Revision) {
		return nil, stale
	}
	// Acquire the write lock before checking occupancy and replacing details.
	res, e := a.Exec("UPDATE device_references SET revision=revision+1,updatedAt=? WHERE project_id=? AND id=? AND revision=?", nowSQL(), a.project, b.ReferenceID, b.Revision)
	if e != nil {
		return nil, e
	}
	if n, e := res.RowsAffected(); e != nil || n != 1 {
		return nil, stale
	}
	if _, e = a.Exec("DELETE FROM signal_loops WHERE project_id=? AND reference_id=? AND signal_id=? AND ordinal=?", a.project, b.ReferenceID, b.SignalID, b.Ordinal); e != nil {
		return nil, e
	}
	if !b.Clear {
		v := make(map[string]string, len(loopFields))
		for _, key := range loopFields {
			v[key], _ = before[key].(string)
		}
		for key, raw := range b.Values {
			if raw == nil {
				return nil, invalid()
			}
			value := strings.TrimSpace(*raw)
			if !slices.Contains(loopFields, key) || len([]rune(value)) > 255 || strings.IndexFunc(value, unicode.IsControl) >= 0 {
				return nil, invalid()
			}
			v[key] = value
		}
		if required := fixedNature(before["type"]); required != "" && v["nature"] != required {
			return nil, bad("LOOP_NATURE", "Для NET выберите сетевой сигнал, для VAR — логический")
		}
		if e = a.validateLoop(v); e != nil {
			return nil, e
		}
		fields := record{"project_id": a.project, "reference_id": b.ReferenceID, "signal_id": b.SignalID, "ordinal": b.Ordinal}
		for key, value := range v {
			fields[key] = value
		}
		if _, e = insertReferenceFields(a.Tx, a.request, "signal_loops", fields); e != nil {
			return nil, e
		}
	}
	after, e := a.loopRow(b.loopKey)
	if e != nil {
		return nil, e
	}
	_, e = a.Exec("INSERT INTO device_history(project_id,reference_id,actor,before_data,after_data) VALUES(?,?,?,?,?)", a.project, b.ReferenceID, a.user.ID, encodeJSON(record{"loop": before}), encodeJSON(record{"loop": after}))
	return after, e
}

func (a *workspace) validateLoop(v map[string]string) error {
	switch v["nature"] {
	case "physical":
	case "logical", "network", "unclassified":
		for _, key := range []string{"module", "slot", "channel", "terminal", "cable", "core"} {
			if v[key] != "" {
				return bad("LOOP_PHYSICAL", "Выберите физический сигнал для назначения канала и подключения")
			}
		}
	default:
		return bad("LOOP_NATURE", "Выберите природу сигнала")
	}
	switch v["dataType"] {
	case "", "BOOL", "INT", "UINT", "WORD", "REAL", "DINT", "UDINT", "DWORD":
	default:
		return invalid()
	}
	if v["channel"] != "" && (v["cabinet"] == "" || v["plc"] == "" || v["station"] == "" || v["module"] == "" || v["slot"] == "") {
		return bad("LOOP_CHANNEL", "Для канала укажите шкаф, ПЛК, станцию, модуль и слот")
	}
	if v["address"] != "" && v["plc"] == "" {
		return bad("LOOP_ADDRESS", "Для адреса укажите ПЛК")
	}
	if v["core"] != "" && v["cable"] == "" {
		return bad("LOOP_CORE", "Для жилы укажите кабель")
	}
	if v["terminal"] != "" && v["cabinet"] == "" {
		return bad("LOOP_TERMINAL", "Для клеммы укажите шкаф")
	}
	rows, e := a.QueryContext(a.request.Context(), `SELECT tag,cabinet,plc,station,module,slot,channel,address,cable,core,terminal,variable,scada
 FROM signal_loops WHERE project_id=?`, a.project)
	if e != nil {
		return e
	}
	defer rows.Close()
	names, e := rows.Columns()
	if e != nil {
		return e
	}
	fields := make([]string, len(names))
	dest := make([]any, len(names))
	row := make(map[string]string, len(names))
	for i := range fields {
		dest[i] = &fields[i]
	}
	for rows.Next() {
		if e = rows.Scan(dest...); e != nil {
			return e
		}
		for i, name := range names {
			row[name] = fields[i]
		}
		same := func(names ...string) bool {
			for _, name := range names {
				if !strings.EqualFold(v[name], row[name]) {
					return false
				}
			}
			return true
		}
		switch {
		case v["channel"] != "" && same("cabinet", "plc", "station", "slot", "channel"):
			return conflict("Этот канал уже занят другим сигналом")
		case v["module"] != "" && v["slot"] != "" && row["module"] != "" && same("cabinet", "plc", "station", "slot") && !same("module"):
			return conflict("В этом слоте указан другой модуль")
		case v["terminal"] != "" && same("cabinet", "terminal"):
			return conflict("Клемма в этом шкафу уже занята")
		case v["core"] != "" && same("cable", "core"):
			return conflict("Эта жила кабеля уже занята")
		case v["address"] != "" && same("plc", "address"):
			return conflict("Адрес уже занят на этом ПЛК")
		case v["variable"] != "" && same("plc", "variable"):
			return conflict("Указанная переменная ПЛК уже используется")
		case v["scada"] != "" && same("scada"):
			return conflict("Тег SCADA уже используется")
		case v["tag"] != "" && same("tag"):
			return conflict("Обозначение сигнала уже используется")
		}
	}
	return rows.Err()
}
