package engineering

import (
	"fmt"
	"math"
	"strconv"
	"strings"
)

func (p *P7) checkEquipmentCounts(sheet *Sheet) {
	counts := make(map[int][5]int)
	for _, s := range p.Signals {
		if idx := p7Types[s.Type]; idx < 5 {
			c := counts[s.EquipmentRow]
			c[idx]++
			counts[s.EquipmentRow] = c
		}
	}
	for _, e := range p.Equipment {
		row := p7Row(sheet.Rows[e.Row])
		var differences []string
		for i, want := range counts[e.Row] {
			v := row.get('V' + byte(i))
			if v == "" {
				continue
			}
			if n, err := strconv.ParseFloat(v, 64); err != nil || n != float64(want) {
				name := [...]string{"DI", "DO", "AI", "AO", "NET"}[i]
				differences = append(differences, fmt.Sprintf("%s в книге %s, расчёт %d", name, v, want))
			}
		}
		if len(differences) > 0 {
			p.Problems = append(p.Problems, p7Warning(p7Equipment, e.Row, "count_mismatch", e.Tag+": "+strings.Join(differences, ", ")))
		}
	}
}

func (p *P7) checkSignalCache(sheet *Sheet) {
	if sheet == nil || len(p7Rows(sheet, 2)) == 0 {
		p.Problems = append(p.Problems, p7Warning(p7Signals, 2, "missing_cache", "Нет сохранённых результатов для сверки сигналов"))
		return
	}
	equipment := map[int]Equipment{}
	for _, e := range p.Equipment {
		equipment[e.Row] = e
	}
	for _, s := range p.Signals {
		e := equipment[s.EquipmentRow]
		want := p7SignalValues(e, s)
		row := sheet.Rows[s.Row]
		var diff []string
		for i, v := range want {
			col := 'A' + byte(i)
			cached := ""
			if i < len(row) {
				cached = row[i]
			}
			if cached != v {
				diff = append(diff, string(col))
			}
		}
		if len(diff) > 0 {
			p.Problems = append(p.Problems, p7Warning(p7Signals, s.Row, "cache_mismatch", fmt.Sprintf("%s: сохранённый сигнал отличается от расчёта в столбцах %s", s.Owner, strings.Join(diff, ", "))))
		}
	}
	for _, i := range p7Rows(sheet, len(p.Signals)+2) {
		for _, v := range sheet.Rows[i][:min(len(sheet.Rows[i]), 18)] {
			if p7Text(v) != "" {
				p.Problems = append(p.Problems, p7Warning(p7Signals, i, "cache_mismatch", "Сохранённая строка отсутствует в расчёте"))
				break
			}
		}
	}
}

func (p *P7) checkSummary(sheet *Sheet) {
	if sheet != nil {
		v := p7Row(sheet.Rows[1]).get('B')
		n, err := strconv.ParseFloat(strings.TrimSuffix(v, "%"), 64)
		if !strings.HasSuffix(v, "%") {
			n *= 100
		}
		if err == nil && n >= 0 && n <= 100 && math.Abs(n-math.Round(n)) < 1e-8 {
			p.Reserve = int(math.Round(n))
		} else {
			p.Problems = append(p.Problems, p7Warning(p7Summary, 1, "invalid_reserve", "Некорректный резерв B1, для расчёта принято 20 %"))
		}
	}
	if sheet == nil || len(p7Rows(sheet, 4)) == 0 {
		p.Problems = append(p.Problems, p7Warning(p7Summary, 4, "missing_cache", "Нет сохранённой сводки для сверки шкафов"))
		return
	}
	cabinets := Summarize(p.Signals, p.Reserve)
	var total [14]int
	// Excel appends a total after the last cabinet. Add already rounded
	// quantities to avoid sizing modules across different cabinets.
	for i := 0; i <= len(cabinets); i++ {
		name, want := "ИТОГО", total
		if i < len(cabinets) {
			c := cabinets[i]
			name = c.Name
			copy(want[:4], c.IO[:])
			want[4] = c.IO[0] + c.IO[1] + c.IO[2] + c.IO[3]
			copy(want[5:9], c.Reserved[:])
			want[9] = c.Typical
			copy(want[10:], c.Modules[:])
			for j, n := range want {
				total[j] += n
			}
		}
		row := p7Row(sheet.Rows[i+4])
		var diff []string
		if row.get('A') != name {
			diff = append(diff, "A")
		}
		for j, n := range want {
			col := 'E' + byte(j)
			if value, err := strconv.ParseFloat(row.get(col), 64); err != nil || value != float64(n) {
				diff = append(diff, string(col))
			}
		}
		if len(diff) > 0 {
			p.Problems = append(p.Problems, p7Warning(p7Summary, i+4, "summary_mismatch", name+": сводка отличается от расчёта в столбцах "+strings.Join(diff, ", ")))
		}
	}
	for _, i := range p7Rows(sheet, len(cabinets)+5) {
		if p7Row(sheet.Rows[i]).get('A') != "" {
			p.Problems = append(p.Problems, p7Warning(p7Summary, i, "summary_mismatch", "Сохранённый шкаф отсутствует в расчёте"))
		}
	}
}
