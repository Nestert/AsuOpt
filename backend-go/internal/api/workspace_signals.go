package api

import (
	"bytes"
	"context"
	"fmt"
	"path/filepath"
	"strings"
	"time"
)

const projectSignalQuery = `SELECT s.id,s.name,s.type,s.description,s.category,s.connectionType,s.voltage,
 count(a.reference_id) devices,coalesce(sum(a.quantity),0) quantity
 FROM project_signals p JOIN signals s ON s.id=p.signal_id
 LEFT JOIN assignments a ON a.project_id=p.project_id AND a.signal_id=p.signal_id
 WHERE p.project_id=?`

func (a *workspace) projectSignals() (any, error) {
	rows, e := a.records(projectSignalQuery+" GROUP BY s.id ORDER BY s.type,s.name,s.id", a.project)
	if e != nil {
		return nil, e
	}
	totals := map[string]int64{"AI": 0, "AO": 0, "DI": 0, "DO": 0, "NET": 0, "VAR": 0}
	for _, row := range rows {
		kind, _ := row["type"].(string)
		totals[kind] += row["quantity"].(int64)
		row["token"] = digest([]byte(encodeJSON(row)))
	}
	return record{"items": rows, "total": len(rows), "totals": totals}, nil
}

// Schema 011 supports both a legacy global catalogue and project-owned signals.
// Only project_signals establishes membership. Counts always come from assignments.
func (a *workspace) insertProjectSignal(fields record) (int64, error) {
	var owned bool
	if e := a.QueryRow("SELECT EXISTS(SELECT 1 FROM pragma_table_info('signals') WHERE name='project_id')").Scan(&owned); e != nil {
		return 0, e
	}
	stamp := nowSQL()
	values := record{
		"name": fields["name"], "type": fields["type"], "description": fields["description"],
		"category": fields["category"], "connectionType": fields["connectionType"], "voltage": fields["voltage"],
		"totalCount": 0, "createdAt": stamp, "updatedAt": stamp,
	}
	if owned {
		values["project_id"] = a.project
	}
	id, e := insertReferenceFields(a.Tx, a.request, "signals", values)
	if e != nil {
		return 0, e
	}
	_, e = a.Exec("INSERT INTO project_signals(project_id,signal_id) VALUES(?,?)", a.project, id)
	return id, e
}

func (a *workspace) createProjectSignal() (any, error) { return a.saveProjectSignal(0) }
func (a *workspace) updateProjectSignal() (any, error) {
	id, e := routeID(a.request, "id")
	if e != nil {
		return nil, invalid()
	}
	return a.saveProjectSignal(id)
}
func (a *workspace) signalForEdit(id int) error {
	row, e := a.one(projectSignalQuery+" AND s.id=? GROUP BY s.id", a.project, id)
	if e != nil {
		return e
	}
	if row["devices"] != int64(0) {
		return conflict("Сигнал назначен устройствам. Сначала снимите назначения в карточках устройств.")
	}
	if token := a.request.Header.Get("If-Match"); token != "" && token != `"`+digest([]byte(encodeJSON(row)))+`"` {
		return conflict("Сигнал изменился. Откройте его повторно.")
	}
	return nil
}

func (a *workspace) saveProjectSignal(id int) (any, error) {
	if a.user.Role != "admin" {
		return nil, forbidden()
	}
	var b struct{ Name, Type, Description, Category, ConnectionType, Voltage string }
	if a.decode(&b) != nil {
		return nil, invalid()
	}
	b.Name = strings.TrimSpace(b.Name)
	switch b.Type {
	case "AI", "AO", "DI", "DO", "NET", "VAR":
	default:
		return nil, invalid()
	}
	if b.Name == "" || len([]rune(b.Description)) > 4000 {
		return nil, invalid()
	}
	for _, s := range []string{b.Name, b.Category, b.ConnectionType, b.Voltage} {
		if len([]rune(s)) > 255 {
			return nil, invalid()
		}
	}
	if id != 0 {
		if e := a.signalForEdit(id); e != nil {
			return nil, e
		}
	}
	names, e := a.records(`SELECT s.name FROM signals s JOIN project_signals p ON p.signal_id=s.id
 WHERE p.project_id=? AND s.id<>? AND s.type=?`, a.project, id, b.Type)
	if e != nil {
		return nil, e
	}
	for _, r := range names {
		if strings.EqualFold(strings.TrimSpace(r["name"].(string)), b.Name) {
			return nil, conflict("Сигнал с таким названием и типом уже есть в проекте")
		}
	}
	fields := record{
		"name": b.Name, "type": b.Type, "description": strings.TrimSpace(b.Description),
		"category": strings.TrimSpace(b.Category), "connectionType": strings.TrimSpace(b.ConnectionType),
		"voltage": strings.TrimSpace(b.Voltage),
	}
	var shared bool
	if id != 0 {
		if e = a.QueryRow("SELECT EXISTS(SELECT 1 FROM project_signals WHERE signal_id=? AND project_id<>?)", id, a.project).Scan(&shared); e != nil {
			return nil, e
		}
	}
	if id == 0 || shared {
		next, e := a.insertProjectSignal(fields)
		if e == nil && shared {
			e = a.detachProjectSignal(id)
		}
		return record{"id": next}, e
	}
	_, e = a.Exec(`UPDATE signals SET name=?,type=?,description=?,category=?,connectionType=?,voltage=?,updatedAt=?
 WHERE id=? AND EXISTS(SELECT 1 FROM project_signals WHERE signal_id=signals.id AND project_id=?)`,
		fields["name"], fields["type"], fields["description"], fields["category"], fields["connectionType"], fields["voltage"], nowSQL(), id, a.project)
	return record{"id": id}, e
}

// Leave legacy device_signals references untouched, including unresolved imports.
func (a *workspace) detachProjectSignal(id int) error {
	_, e := a.Exec("DELETE FROM project_signals WHERE project_id=? AND signal_id=?", a.project, id)
	return e
}
func (a *workspace) deleteProjectSignal() (any, error) {
	if a.user.Role != "admin" {
		return nil, forbidden()
	}
	id, e := routeID(a.request, "id")
	if e != nil {
		return nil, invalid()
	}
	if e = a.signalForEdit(id); e != nil {
		return nil, e
	}
	return record{"id": id}, a.detachProjectSignal(id)
}

func (a *workspace) exportProjectSignals() (any, error) {
	format := a.request.URL.Query().Get("format")
	if format != "" && format != "xlsx" && format != "pdf" {
		return nil, invalid()
	}
	loops, e := a.loopExport()
	if e != nil {
		return nil, e
	}
	if format == "pdf" {
		return a.signalRegisterPDF(loops)
	}
	definitions, e := a.records(`SELECT s.id,s.description,s.category,s.connectionType,s.voltage
 FROM signals s JOIN project_signals p ON p.signal_id=s.id WHERE p.project_id=?`, a.project)
	if e != nil {
		return nil, e
	}
	byID := make(map[any]record, len(definitions))
	for _, r := range definitions {
		byID[r["id"]] = r
	}
	columns := []sheetColumn{
		{"Система", 18}, {"Позиция", 24}, {"Описание устройства", 42}, {"Тип", 10}, {"Сигнал", 35}, {"№", 8},
		{"Описание сигнала", 40}, {"Категория", 22}, {"Подключение", 22}, {"Напряжение / ток", 22},
		{"Природа", 16}, {"Тег", 24}, {"Шкаф", 16}, {"ПЛК", 18}, {"Станция", 16}, {"Модуль", 20},
		{"Слот", 10}, {"Канал", 10}, {"Адрес", 18}, {"Интерфейс", 20}, {"Кабель", 16}, {"Жила", 12},
		{"Клемма", 16}, {"Переменная ПЛК", 28}, {"Тип данных", 14}, {"SCADA", 26}, {"Примечание", 40},
	}
	rows := make([][]any, 0, len(loops))
	for _, l := range loops {
		def := byID[l["signalId"]]
		row := []any{l["systemCode"], l["posDesignation"], l["description"], l["type"], l["name"], l["ordinal"],
			def["description"], def["category"], def["connectionType"], def["voltage"]}
		for _, key := range loopFields {
			row = append(row, l[key])
		}
		rows = append(rows, row)
	}
	data, e := makeXLSX("Сигналы", columns, rows, true)
	return download{fmt.Sprintf("Сигналы_%d.xlsx", a.project), xlsxType, data}, e
}

func (a *workspace) signalRegisterPDF(loops []record) (any, error) {
	if len(loops) > 10000 {
		return nil, &requestError{422, "PDF_LIMIT", "В PDF помещается до 10 000 сигналов. Выберите XLSX."}
	}
	if a.server.PDFWorker == "" {
		return nil, &requestError{503, "PDF_UNAVAILABLE", "Обработчик PDF не настроен"}
	}
	headers := []string{"Позиция", "Тип", "Сигнал", "№", "Тег", "ПЛК", "Адрес", "Переменная", "Тип данных", "SCADA"}
	rows := make([][]any, 0, len(loops))
	for _, l := range loops {
		rows = append(rows, []any{l["posDesignation"], l["type"], l["name"], l["ordinal"], l["tag"], l["plc"], l["address"], l["variable"], l["dataType"], l["scada"]})
	}
	payload := encodeJSON(record{"headers": headers, "rows": rows})
	if len(payload) > 16<<20 {
		return nil, &requestError{422, "PDF_LIMIT", "Объём данных превышает лимит PDF. Выберите XLSX."}
	}
	ctx, cancel := context.WithTimeout(a.request.Context(), 25*time.Second)
	defer cancel()
	cmd := pdfWorkerCommand(ctx, "python3", filepath.Join(filepath.Dir(a.server.PDFWorker), "export_signals_pdf.py"))
	cmd.Stdin = strings.NewReader(payload)
	data, err := cmd.Output()
	if err != nil || len(data) > 64<<20 || !bytes.HasPrefix(data, []byte("%PDF-")) {
		return nil, &requestError{500, "PDF_FAILED", "Не удалось сформировать PDF. Попробуйте XLSX."}
	}
	return download{fmt.Sprintf("Сигналы_%d.pdf", a.project), "application/pdf", data}, nil
}
