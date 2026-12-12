package api

import (
	"fmt"
	"regexp"
	"sort"
	"strings"
)

const normsSQL = "SELECT kind,ai AI,ao AO,di DI,do_count AS DO FROM signal_requirements WHERE project_id=? ORDER BY kind"

func (a *workspace) norms() (any, error) {
	rows, err := a.records(normsSQL, a.project)
	if err != nil {
		return nil, err
	}
	kinds, err := a.records("SELECT deviceType kind,count(*) devices FROM device_references WHERE project_id=? GROUP BY deviceType ORDER BY deviceType", a.project)
	if err != nil {
		return nil, err
	}
	return record{"items": rows, "kinds": kinds, "token": digest([]byte(encodeJSON([]any{a.project, rows})))}, nil
}

func (a *workspace) setNorm() (any, error) {
	if a.user.Role != "admin" {
		return nil, forbidden()
	}
	var rule struct {
		Token, Kind    string
		AI, AO, DI, DO *int
		Remove         bool
	}
	if a.decode(&rule) != nil || strings.TrimSpace(rule.Kind) == "" {
		return nil, invalid()
	}
	current, err := a.norms()
	if err != nil {
		return nil, err
	}
	if rule.Token != current.(record)["token"] {
		return nil, conflict("Нормы изменились. Обновите список.")
	}
	if rule.Remove {
		_, err = a.Exec("DELETE FROM signal_requirements WHERE project_id=? AND kind=?", a.project, rule.Kind)
	} else {
		for _, n := range []*int{rule.AI, rule.AO, rule.DI, rule.DO} {
			if n == nil || *n < 0 || *n > 1000000 {
				return nil, invalid()
			}
		}
		res, e := a.Exec(`INSERT INTO signal_requirements(project_id,kind,ai,ao,di,do_count)
   SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM device_references WHERE project_id=? AND deviceType=?)
   ON CONFLICT(project_id,kind) DO UPDATE SET ai=excluded.ai,ao=excluded.ao,di=excluded.di,do_count=excluded.do_count`,
			a.project, rule.Kind, *rule.AI, *rule.AO, *rule.DI, *rule.DO, a.project, rule.Kind)
		if e != nil {
			return nil, e
		}
		if n, e := res.RowsAffected(); e != nil || n != 1 {
			return nil, invalid()
		}
	}
	if err != nil {
		return nil, err
	}
	return a.norms()
}

// Only compare explicitly chosen reference lines with siblings in the same
// system and tag family. A terminal number alone is not evidence of a line.
var linePattern = regexp.MustCompile(`^(.+?[-_.])([0-9]+)[-_.](.+)$`)

type lineKey struct{ system, family, line string }

func compareLines(rows []record, system, base string) (record, error) {
	groups := map[lineKey]map[string][]record{}
	keys := []lineKey{}
	unknown := 0
	var selected lineKey
	for _, row := range rows {
		tag := linePattern.FindStringSubmatch(fmt.Sprint(row["posDesignation"]))
		if tag == nil {
			unknown++
			continue
		}
		sys, _ := row["systemCode"].(string)
		key := lineKey{sys, tag[1], tag[1] + tag[2]}
		if groups[key] == nil {
			groups[key] = map[string][]record{}
			keys = append(keys, key)
		}
		groups[key][tag[3]] = append(groups[key][tag[3]], row)
		if key.system == system && key.line == base {
			selected = key
		}
	}
	if base != "" && selected.line == "" {
		return nil, invalid()
	}
	sort.Slice(keys, func(i, j int) bool {
		if keys[i].system != keys[j].system {
			return keys[i].system < keys[j].system
		}
		return keys[i].line < keys[j].line
	})
	lines, items := []record{}, []record{}
	compared := 0
	for _, key := range keys {
		lines = append(lines, record{"system": key.system, "line": key.line})
		if selected.line == "" || key.system != system || key.family != selected.family || key == selected {
			continue
		}
		compared++
		roles := map[string]bool{}
		for role := range groups[selected] {
			roles[role] = true
		}
		for role := range groups[key] {
			roles[role] = true
		}
		names := []string{}
		for role := range roles {
			names = append(names, role)
		}
		sort.Strings(names)
		for _, role := range names {
			left, right := groups[selected][role], groups[key][role]
			add := func(field string, before, after any) {
				finding := record{"severity": "warning", "line": key.line, "role": role, "field": field, "before": before, "after": after}
				if len(right) == 1 {
					finding["deviceId"] = right[0]["id"]
				}
				if len(left) == 1 {
					finding["baseId"] = left[0]["id"]
				}
				items = append(items, finding)
			}
			switch {
			case len(left) > 1 || len(right) > 1:
				add("Неоднозначная позиция", len(left), len(right))
			case len(left) == 0:
				add("Дополнительная позиция", nil, right[0]["posDesignation"])
			case len(right) == 0:
				add("Нет позиции", left[0]["posDesignation"], nil)
			default:
				for _, field := range []string{"deviceType", "category", "AI", "AO", "DI", "DO", "NET", "VAR", "plcType", "exVersion"} {
					if left[0][field] != right[0][field] {
						add(field, left[0][field], right[0][field])
					}
				}
			}
		}
	}
	return record{"lines": lines, "unclassified": unknown, "compared": compared, "items": items}, nil
}
func (a *workspace) lines() (any, error) {
	rows, err := a.records("SELECT "+refColumns+","+countColumns+refsFrom+countsJoin+" WHERE d.project_id=? ORDER BY d.id", a.project)
	if err != nil {
		return nil, err
	}
	q := a.request.URL.Query()
	return compareLines(rows, q.Get("system"), q.Get("base"))
}
