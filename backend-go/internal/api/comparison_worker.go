package api

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

type extractedPage struct {
	Page int    `json:"page"`
	Text string `json:"text"`
}
type extractedPDF struct {
	PageCount int             `json:"pageCount"`
	Pages     []extractedPage `json:"pages"`
	Warnings  []string        `json:"warnings"`
}
type textDiff struct {
	Page                   int      `json:"page"`
	Changed                bool     `json:"changed"`
	Added                  []string `json:"added"`
	Removed                []string `json:"removed"`
	pageAdded, pageRemoved bool
}

var horizontalSpace = regexp.MustCompile(`[ \t]+`)

func normalizeComparison(s string) string {
	s = strings.ReplaceAll(s, "\r\n", "\n")
	s = horizontalSpace.ReplaceAllString(s, " ")
	out := []string{}
	for _, l := range strings.Split(s, "\n") {
		l = strings.TrimSpace(l)
		if l != "" {
			out = append(out, l)
		}
	}
	return strings.Join(out, "\n")
}
func diffLines(s string) []string {
	out := []string{}
	for _, line := range strings.Split(s, "\n") {
		if strings.TrimSpace(line) != "" {
			out = append(out, line)
		}
	}
	return out
}

// Match occurrences, not just distinct values: separate cells may contain the same number.
func subtractLines(a, b []string) []string {
	counts := map[string]int{}
	for _, line := range b {
		counts[line]++
	}
	out := []string{}
	for _, line := range a {
		if counts[line] > 0 {
			counts[line]--
		} else {
			out = append(out, line)
		}
	}
	return out
}
func readable(pdf extractedPDF) bool {
	if len(pdf.Pages) == 0 {
		return false
	}
	for _, p := range pdf.Pages {
		if strings.TrimSpace(p.Text) == "" {
			return false
		}
	}
	return true
}
func comparePages(base, target []extractedPage) []textDiff {
	out := []textDiff{}
	for i := 0; i < len(base) || i < len(target); i++ {
		d := textDiff{Added: []string{}, Removed: []string{}}
		switch {
		case i >= len(base):
			d.Page = target[i].Page
			d.Changed = true
			d.Added = diffLines(target[i].Text)
			d.pageAdded = true
		case i >= len(target):
			d.Page = base[i].Page
			d.Changed = true
			d.Removed = diffLines(base[i].Text)
			d.pageRemoved = true
		default:
			b, t := normalizeComparison(base[i].Text), normalizeComparison(target[i].Text)
			d.Page = base[i].Page
			d.Changed = b != t
			if d.Changed {
				bl, tl := diffLines(b), diffLines(t)
				d.Added = subtractLines(tl, bl)
				d.Removed = subtractLines(bl, tl)
			}
		}
		out = append(out, d)
	}
	return out
}
func (s Server) extractVersion(ctx context.Context, v version) (extractedPDF, error) {
	var result extractedPDF
	root := filepath.Join(s.FixtureRoot, "uploads", "documents")
	file := filepath.Join(s.FixtureRoot, v.storage)
	rr, e := filepath.EvalSymlinks(root)
	if e != nil {
		return result, e
	}
	rf, e := filepath.EvalSymlinks(file)
	if e != nil || !inside(rr, rf) {
		return result, fmt.Errorf("Файл недоступен")
	}
	if s.PDFWorker == "" {
		return result, fmt.Errorf("PDF worker недоступен")
	}
	dir, e := os.MkdirTemp("", "asuopt-go-compare-")
	if e != nil {
		return result, e
	}
	defer os.RemoveAll(dir)
	out := filepath.Join(dir, "text.json")
	deadline, cancel := context.WithTimeout(ctx, 120*time.Second)
	defer cancel()
	cmd := exec.CommandContext(deadline, "python3", filepath.Join(filepath.Dir(s.PDFWorker), "extract_pdf_text.py"), rf, out)
	if e = cmd.Run(); e != nil {
		return result, e
	}
	info, e := os.Stat(out)
	if e != nil || info.Size() > 32<<20 {
		return result, fmt.Errorf("Некорректный результат PDF worker")
	}
	raw, e := os.ReadFile(out)
	if e != nil {
		return result, e
	}
	e = json.Unmarshal(raw, &result)
	return result, e
}
func (s Server) runVersionComparison(id int64, base, target version) {
	_ = s.runVersionComparisonContext(context.Background(), id, base, target)
}
func (s Server) runVersionComparisonContext(parent context.Context, id int64, base, target version) error {
	ctx, cancel := context.WithTimeout(parent, 5*time.Minute)
	defer cancel()
	now := func() string { return time.Now().UTC().Format("2006-01-02 15:04:05.000 +00:00") }
	claim, e := s.DB.ExecContext(ctx, "UPDATE document_comparisons SET status='RUNNING',started_at=? WHERE id=? AND status IN ('PENDING','RUNNING')", now(), id)
	if e != nil {
		return e
	}
	if n, e := claim.RowsAffected(); e != nil || n != 1 {
		return fmt.Errorf("comparison is not recoverable")
	}
	status := "DONE"
	warnings := []string{}
	report := ""
	data := map[string]any{"diffs": []textDiff{}, "pageCount": 0}
	pdf := func(v version) bool {
		return strings.Contains(v.mime.String, "pdf") || strings.HasSuffix(strings.ToLower(v.filename), ".pdf")
	}
	if !pdf(base) || !pdf(target) {
		warnings = append(warnings, "Один или оба файла не являются PDF. Текстовое сравнение недоступно.")
		report = "Сравнение недоступно: файлы должны быть в формате PDF."
	} else {
		b, e := s.extractVersion(ctx, base)
		if e != nil {
			warnings = append(warnings, "Ошибка извлечения текста из базовой версии: "+e.Error())
		}
		t, e := s.extractVersion(ctx, target)
		if e != nil {
			warnings = append(warnings, "Ошибка извлечения текста из целевой версии: "+e.Error())
		}
		warnings = append(warnings, b.Warnings...)
		warnings = append(warnings, t.Warnings...)
		if !readable(b) || !readable(t) {
			status = "FAILED"
			report = "Сравнение недоступно: не на всех листах обеих версий удалось извлечь текст."
			warnings = append(warnings, report)
		} else {
			diffs := comparePages(b.Pages, t.Pages)
			changed := 0
			for _, d := range diffs {
				if d.Changed {
					changed++
				}
			}
			count := b.PageCount
			if t.PageCount > count {
				count = t.PageCount
			}
			data = map[string]any{"baseVersionId": base.id, "targetVersionId": target.id, "pageCount": count, "changedPages": changed, "diffs": diffs}
			lines := []string{fmt.Sprintf("Отчёт сравнения версий: v%d → v%d", base.number, target.number), "Дата: " + time.Now().Format("02.01.2006, 15:04:05"), fmt.Sprintf("Изменённых листов: %d из %d", changed, len(diffs)), ""}
			if changed == 0 {
				lines = append(lines, "Текст не изменился. Графика не сравнивалась.")
			}
			for _, d := range diffs {
				if !d.Changed {
					continue
				}
				lines = append(lines, fmt.Sprintf("──── Лист %d ────", d.Page))
				if d.pageRemoved {
					lines = append(lines, "  Страница удалена в новой версии.")
				} else if d.pageAdded {
					lines = append(lines, "  Новая страница.")
				} else {
					if len(d.Removed) == 0 && len(d.Added) == 0 {
						lines = append(lines, "  Изменился порядок строк.")
					}
					if len(d.Removed) > 0 {
						lines = append(lines, "  Удалено:")
						for _, l := range d.Removed {
							lines = append(lines, "    − "+l)
						}
					}
					if len(d.Added) > 0 {
						lines = append(lines, "  Добавлено:")
						for _, l := range d.Added {
							lines = append(lines, "    + "+l)
						}
					}
				}
				lines = append(lines, "")
			}
			report = strings.Join(lines, "\n")
		}
	}
	raw, _ := json.Marshal(data)
	var warning any
	if len(warnings) > 0 {
		b, _ := json.Marshal(warnings)
		warning = string(b)
	}
	_, e = s.DB.ExecContext(ctx, "UPDATE document_comparisons SET status=?,report_text=?,report_json=?,warnings=?,finished_at=? WHERE id=? AND status='RUNNING'", status, report, string(raw), warning, now(), id)
	return e
}
