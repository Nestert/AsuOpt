package engineering

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"errors"
	"fmt"
	"math"
	"regexp"
	"sort"
	"strconv"
	"unicode/utf8"
)

type xlsxSpan struct {
	col, start, end int
	numeric         bool
}
type xlsxRowEdit struct {
	start  int
	cells  []xlsxSpan
	values map[int]string
}

func planXLSXRows(changes map[string]string) (map[int]*xlsxRowEdit, error) {
	edits := map[int]*xlsxRowEdit{}
	for ref, value := range changes {
		r, c, err := xlsxPosition(ref)
		if err != nil {
			return nil, err
		}
		if !utf8.ValidString(value) || utf8.RuneCountInString(value) > 32767 {
			return nil, fmt.Errorf("недопустимое значение %s", ref)
		}
		for _, ch := range value {
			if ch < 32 && ch != '\t' && ch != '\n' && ch != '\r' || ch == 0xfffe || ch == 0xffff {
				return nil, fmt.Errorf("недопустимый символ в %s", ref)
			}
		}
		if edits[r] == nil {
			edits[r] = &xlsxRowEdit{values: map[int]string{}}
		}
		edits[r].values[c] = value
	}
	return edits, nil
}

var (
	xlsxNumber     = regexp.MustCompile(`^-?(0|[1-9][0-9]*)(\.[0-9]+)?([Ee][+-]?[0-9]+)?$`)
	xlsxAttributes = regexp.MustCompile(`\s+([^\s=]+)\s*=\s*("[^"]*"|'[^']*')`)
)

// Only replace the cell's type and contents. Preserve original style and other
// attributes verbatim. Text, even if it starts with '=', never becomes a formula.
func writeXLSXCell(out *bytes.Buffer, ref, value string, old []byte, numeric bool) {
	out.WriteString(`<c r="` + ref + `"`)
	if len(old) > 0 {
		opening := old[:bytes.IndexByte(old, '>')]
		for _, a := range xlsxAttributes.FindAllSubmatch(opening, -1) {
			if key := string(a[1]); key != "r" && key != "t" {
				out.Write(a[0])
			}
		}
	}
	if numeric && xlsxNumber.MatchString(value) {
		if n, err := strconv.ParseFloat(value, 64); err == nil && !math.IsInf(n, 0) {
			out.WriteString(`><v>` + value + `</v></c>`)
			return
		}
	}
	out.WriteString(` t="inlineStr"><is><t xml:space="preserve">`)
	xml.EscapeText(out, []byte(value))
	out.WriteString(`</t></is></c>`)
}

func patchXLSXRows(data []byte, edits map[int]*xlsxRowEdit) ([]byte, error) {
	rows := make([]int, 0, len(edits))
	for r := range edits {
		rows = append(rows, r)
	}
	sort.Ints(rows)
	var out bytes.Buffer
	cursor := 0
	for _, r := range rows {
		edit := edits[r]
		if edit.start == 0 {
			return nil, fmt.Errorf("строка %d отсутствует в шаблоне", r)
		}
		cols := make([]int, 0, len(edit.values))
		for c := range edit.values {
			cols = append(cols, c)
		}
		sort.Ints(cols)
		selfClosing := bytes.HasSuffix(data[:edit.start], []byte("/>"))
		if selfClosing {
			out.Write(data[cursor : edit.start-2])
			out.WriteByte('>')
		} else {
			out.Write(data[cursor:edit.start])
		}
		cursor = edit.start
		i := 0
		for _, c := range cols {
			for i < len(edit.cells) && edit.cells[i].col < c {
				out.Write(data[cursor:edit.cells[i].end])
				cursor = edit.cells[i].end
				i++
			}
			var old []byte
			var numeric bool
			if i < len(edit.cells) && edit.cells[i].col == c {
				cell := edit.cells[i]
				out.Write(data[cursor:cell.start])
				old = data[cell.start:cell.end]
				numeric = cell.numeric
				cursor = cell.end
				i++
			}
			writeXLSXCell(&out, xlsxRef(r, c), edit.values[c], old, numeric)
			if out.Len() > maxXLSXPart {
				return nil, errors.New("превышен размер листа")
			}
		}
		if selfClosing {
			out.WriteString("</row>")
		}
	}
	if out.Len()+len(data)-cursor > maxXLSXPart {
		return nil, errors.New("превышен размер листа")
	}
	out.Write(data[cursor:])
	return out.Bytes(), nil
}

// PatchBook changes A1 cells in existing rows. Unmodified members retain their
// compressed payload, including drawings, comments, styles and other worksheets.
func PatchBook(raw []byte, changes map[string]map[string]string) ([]byte, error) {
	count, size := 0, 0
	for _, cells := range changes {
		for _, value := range cells {
			count++
			size += len(value)
			if count > 100000 || size > 8<<20 {
				return nil, errors.New("слишком много изменений XLSX")
			}
		}
	}
	if count == 0 {
		return raw, nil
	}
	p, err := openXLSX(raw)
	if err != nil {
		return nil, err
	}
	byPart := map[string]string{}
	for name, cells := range changes {
		if len(cells) == 0 {
			continue
		}
		part := p.sheets[name]
		if part == "" {
			return nil, fmt.Errorf("лист %q отсутствует", name)
		}
		byPart[part] = name
	}
	var out bytes.Buffer
	w := zip.NewWriter(&out)
	if err := w.SetComment(p.zip.Comment); err != nil {
		return nil, err
	}
	for _, f := range p.zip.File {
		name, changed := byPart[f.Name]
		if !changed {
			if err := w.Copy(f); err != nil {
				return nil, err
			}
			continue
		}
		_, data, err := p.readSheet(name, changes[name])
		if err != nil {
			return nil, fmt.Errorf("лист %q: %w", name, err)
		}
		h := f.FileHeader
		dst, err := w.CreateHeader(&h)
		if err != nil {
			return nil, err
		}
		if _, err := dst.Write(data); err != nil {
			return nil, err
		}
	}
	if err := w.Close(); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}
