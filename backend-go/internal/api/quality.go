package api

import (
	"fmt"
	"strings"
	"time"
)

const currentDocuments = ` FROM documents d
 LEFT JOIN document_versions v ON v.id=(SELECT id FROM document_versions WHERE document_id=d.id ORDER BY version_number DESC,id DESC LIMIT 1)
 LEFT JOIN document_reviews r ON r.version_id=v.id `

func (a *workspace) tasks() (any, error) {
	today := a.request.URL.Query().Get("today")
	if today == "" {
		today = time.Now().Format("2006-01-02")
	}
	if _, e := time.Parse("2006-01-02", today); e != nil {
		return nil, invalid()
	}
	rows, e := a.records(`SELECT * FROM (
 SELECT d.id documentId,d.name,v.id versionId,0 page,r.due_date due,
 CASE r.status WHEN 'in_review' THEN 'Согласовать' WHEN 'returned' THEN 'Доработать' ELSE 'Передать на проверку' END action`+currentDocuments+`
 WHERE d.project_id=?1 AND (
 (r.status='in_review' AND EXISTS (SELECT 1 FROM json_each(r.reviewer_ids) WHERE value=?2)
 AND NOT EXISTS(SELECT 1 FROM json_each(r.decisions) WHERE json_extract(value,'$.reviewerId')=?2))
 OR (coalesce(r.status,'draft') IN ('draft','returned') AND (EXISTS(SELECT 1 FROM json_each(r.executor_ids) WHERE value=?2)
 OR (coalesce(json_array_length(r.executor_ids),0)=0 AND d.created_by=?2))))
 UNION ALL
 SELECT d.id,d.name,coalesce(rr.correction_version_id,v.id),coalesce(rr.correction_page,a.page),r.due_date,
 CASE rr.status WHEN 'awaiting_verification' THEN 'Проверить исправление' WHEN 'open' THEN 'Устранить замечание' ELSE 'Назначить исполнителя' END
 FROM documents d JOIN document_versions v ON v.document_id=d.id JOIN document_annotations a ON a.version_id=v.id
 LEFT JOIN document_reviews r ON r.version_id=v.id LEFT JOIN document_remarks rr ON rr.annotation_id=a.id
 WHERE d.project_id=?1 AND ((rr.status='open' AND rr.assignee_id=?2) OR
 ((rr.status='awaiting_verification' OR rr.status IS NULL) AND a.author_id=?2))
 ) ORDER BY page DESC,due IS NULL,due,documentId`, a.project, a.user.ID)
	if e != nil {
		return nil, e
	}
	for _, row := range rows {
		due, _ := row["due"].(string)
		row["overdue"] = due != "" && due < today
	}
	return record{"items": rows, "total": len(rows), "limit": len(rows), "offset": 0}, nil
}

type composition struct {
	Project   record   `json:"project"`
	Devices   []record `json:"devices"`
	Signals   []record `json:"signals"`
	Norms     []record `json:"norms,omitempty"`
	Loops     []record `json:"loops,omitempty"`
	Links     []record `json:"links"`
	Documents []record `json:"documents"`
}

func (a *workspace) inspect() (composition, []record, error) {
	var c composition
	problems := []record{}
	var e error
	c.Project, e = a.one("SELECT id,name,code,description,settings FROM projects WHERE id=?", a.project)
	if e != nil {
		return c, nil, e
	}
	c.Devices, e = a.records("SELECT "+refColumns+","+countColumns+refsFrom+countsJoin+" WHERE d.project_id=? ORDER BY d.id", a.project)
	if e != nil {
		return c, nil, e
	}
	c.Signals, e = a.records(`SELECT d.id referenceId,d.posDesignation,s.id signalId,s.type,s.name,s.category,s.connectionType,s.voltage,s.description,a.quantity count
 FROM assignments a JOIN device_references d ON d.id=a.reference_id AND a.project_id=d.project_id
 JOIN signals s ON s.id=a.signal_id WHERE a.project_id=? ORDER BY d.id,s.id`, a.project)
	if e != nil {
		return c, nil, e
	}
	c.Links, e = a.records(`SELECT reference_id referenceId,version_id versionId,page FROM drawing_links WHERE project_id=? ORDER BY reference_id,version_id,page`, a.project)
	if e != nil {
		return c, nil, e
	}
	c.Documents, e = a.records(`SELECT d.id documentId,d.name,v.id versionId,v.version_number version,v.filename,v.storage_path path,
 f.sha256,r.revision_label label,coalesce(r.status,'draft') status,r.decisions`+currentDocuments+`
 LEFT JOIN pilot_files f ON f.version_id=v.id WHERE d.project_id=? ORDER BY d.id`, a.project)
	if e != nil {
		return c, nil, e
	}
	if len(c.Documents) == 0 {
		problems = append(problems, record{"message": "Добавьте документы проекта"})
	}
	if len(c.Devices) == 0 {
		problems = append(problems, record{"message": "Реестр оборудования пуст"})
	}
	if a.server.Unresolved > 0 {
		problems = append(problems, record{"message": fmt.Sprintf("Не сопоставлено связей в копии • %d", a.server.Unresolved)})
	}
	latest := map[any]bool{}
	for _, d := range c.Documents {
		latest[d["versionId"]] = true
		issue := func(msg string) {
			problems = append(problems, record{"documentId": d["documentId"], "name": d["name"], "message": msg})
		}
		if d["status"] != "approved" {
			issue("Последняя версия не согласована")
		}
		path, _ := d["path"].(string)
		if sum, err := fileDigest(a.server.FixtureRoot, path); err != nil || sum != d["sha256"] {
			issue("Файл отсутствует или изменён")
		}
	}
	unresolved, e := a.records(`SELECT d.id documentId,d.name,v.id versionId,a.page,'Открыто замечание • '||a.comment message
 FROM documents d JOIN document_versions v ON v.document_id=d.id JOIN document_annotations a ON a.version_id=v.id
 LEFT JOIN document_remarks r ON r.annotation_id=a.id WHERE d.project_id=? AND coalesce(r.status,'open')!='closed' ORDER BY a.id`, a.project)
	if e != nil {
		return c, nil, e
	}
	problems = append(problems, unresolved...)
	linked := map[any]bool{}
	for _, l := range c.Links {
		if latest[l["versionId"]] {
			linked[l["referenceId"]] = true
		}
	}
	c.Loops, e = a.records("SELECT * FROM signal_loops WHERE project_id=? ORDER BY reference_id,signal_id,ordinal", a.project)
	if e != nil {
		return c, nil, e
	}
	c.Norms, e = a.records(normsSQL, a.project)
	if e != nil {
		return c, nil, e
	}
	rules := map[any]record{}
	for _, r := range c.Norms {
		rules[r["kind"]] = r
	}
	index := map[any]record{}
	for _, d := range c.Devices {
		index[d["id"]] = d
	}
	for _, key := range []string{"kip", "zra"} {
		rows, e := a.records("SELECT * FROM "+key+"s WHERE project_id=? ORDER BY id", a.project)
		if e != nil {
			return c, nil, e
		}
		for _, row := range rows {
			if d := index[row["deviceReferenceId"]]; d != nil {
				d[key] = row
			}
		}
	}
	seen := map[string]bool{}
	for _, d := range c.Devices {
		issue := func(msg string) {
			problems = append(problems, record{"deviceId": d["id"], "name": d["posDesignation"], "message": msg})
		}
		tag := strings.TrimSpace(strings.ToLower(fmt.Sprint(d["posDesignation"])))
		if tag == "" {
			issue("Отсутствует обозначение")
		} else if seen[tag] {
			issue("Повторное обозначение")
		}
		seen[tag] = true
		if strings.TrimSpace(fmt.Sprint(d["deviceType"])) == "" {
			issue("Не задан тип устройства")
		}
		if d["kip"] != nil && d["zra"] != nil {
			issue("У позиции одновременно заданы КИП и ЗРА")
		}
		for _, key := range []string{"kip", "zra"} {
			if sub, ok := d[key].(record); ok {
				for main, special := range map[string]string{"plcType": "plc", "exVersion": "exVersion"} {
					if nonempty(d[main]) && nonempty(sub[special]) && d[main] != sub[special] {
						issue("Расхождение параметров • " + main)
					}
				}
			}
		}
		if !linked[d["id"]] {
			issue("Нет привязки к листу актуального чертежа")
		}
		if rule := rules[d["deviceType"]]; rule != nil {
			for _, typ := range []string{"AI", "AO", "DI", "DO"} {
				if d[typ].(int64) < rule[typ].(int64) {
					issue(fmt.Sprintf("Недостаточно сигналов %s · назначено %v, нужно %v", typ, d[typ], rule[typ]))
				}
			}
		}
	}
	for _, p := range problems {
		p["severity"] = "error"
	}
	return c, problems, nil
}
func nonempty(v any) bool { return v != nil && strings.TrimSpace(fmt.Sprint(v)) != "" }
