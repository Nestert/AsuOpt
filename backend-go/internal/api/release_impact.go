package api

import (
	"encoding/json"
	"fmt"
	"sort"
	"strconv"
	"strings"
)

// Use the same field comparison as the issue archive. Join both revisions'
// evidence: a sheet removed from the current card still needs review.
func impactRows(old, now composition, metadata ...record) []record {
	docs := map[string]record{}
	for _, d := range metadata {
		docs[fmt.Sprint(d["versionId"])] = d
	}
	baseline := map[string]bool{}
	current := map[string]bool{}
	tags := map[string]string{}
	ids := map[string]any{}
	links := map[string]map[string]record{}
	for i, c := range []composition{old, now} {
		for _, d := range c.Devices {
			k := fmt.Sprint(d["id"])
			tags[k] = fmt.Sprint(d["posDesignation"])
			if i == 1 {
				ids[k] = d["id"]
			}
		}
		for _, d := range c.Documents {
			k := fmt.Sprint(d["versionId"])
			docs[k] = d
			if i == 1 {
				current[k] = true
			} else {
				baseline[k] = true
			}
		}
		for _, l := range c.Links {
			key := fmt.Sprint(l["referenceId"])
			version := fmt.Sprint(l["versionId"])
			if links[key] == nil {
				links[key] = map[string]record{}
			}
			links[key][version+"/"+fmt.Sprint(l["page"])] = record{"versionId": l["versionId"], "page": l["page"], "current": i == 1}
		}
	}
	changes, _ := diff([]byte(encodeJSON(old)), []byte(encodeJSON(now)))
	out := []record{}
	reviewed := map[string]bool{}
	for _, change := range changes {
		field := change["field"].(string)
		if !strings.HasPrefix(field, "Позиция ") {
			continue
		}
		id, part, ok := strings.Cut(strings.TrimPrefix(field, "Позиция "), " / ")
		if !ok {
			continue
		}
		reviewed[id] = true
		related := links[id]
		keys := []string{}
		for k := range related {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		if len(keys) == 0 {
			keys = append(keys, "")
		}
		for _, k := range keys {
			l := related[k]
			version := fmt.Sprint(l["versionId"])
			doc := docs[version]
			row := record{"deviceId": ids[id], "name": tags[id], "field": part, "action": change["action"], "before": change["before"], "after": change["after"],
				"documentId": doc["documentId"], "document": doc["name"], "versionId": l["versionId"], "version": doc["version"], "page": l["page"], "current": current[version] && l["current"] == true}
			out = append(out, row)
		}
	}
	latest := map[string]record{}
	for _, d := range now.Documents {
		latest[fmt.Sprint(d["documentId"])] = d
	}
	label := func(d record) any {
		if d["version"] != nil {
			return d["version"]
		}
		return d["versionId"]
	}
	// A new drawing alone leaves the registry unchanged. Keep old sheet
	// evidence visible until the engineer reviews the new revision.
	for _, l := range old.Links {
		id := fmt.Sprint(l["referenceId"])
		if reviewed[id] || !baseline[fmt.Sprint(l["versionId"])] {
			continue
		}
		d := docs[fmt.Sprint(l["versionId"])]
		next := latest[fmt.Sprint(d["documentId"])]
		if next == nil || fmt.Sprint(next["versionId"]) == fmt.Sprint(l["versionId"]) {
			continue
		}
		out = append(out, record{"deviceId": ids[id], "name": tags[id], "field": "Версия документа", "before": label(d), "after": label(next),
			"documentId": d["documentId"], "document": d["name"], "versionId": l["versionId"], "version": d["version"], "page": l["page"], "current": false})
	}
	return out
}

func (a *workspace) releaseImpact() (any, error) {
	number, e := strconv.Atoi(a.request.URL.Query().Get("base"))
	if e != nil || number < 1 {
		return nil, invalid()
	}
	raw, e := a.frozen(number)
	if e != nil {
		return nil, e
	}
	var old composition
	if e = json.Unmarshal(raw, &old); e != nil {
		return nil, e
	}
	now, _, e := a.inspect()
	if e != nil {
		return nil, e
	}
	// Older versions can be linked without having been the latest at either date.
	rows, e := a.records(`SELECT DISTINCT d.id documentId,d.name,v.id versionId,v.version_number version
 FROM drawing_links l JOIN document_versions v ON v.id=l.version_id
 JOIN documents d ON d.id=v.document_id AND d.project_id=l.project_id WHERE l.project_id=?`, a.project)
	if e != nil {
		return nil, e
	}
	result := impactRows(old, now, rows...)
	return record{"items": result, "total": len(result), "base": number}, nil
}
