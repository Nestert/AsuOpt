package engineering

import (
	"bytes"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"strconv"
	"strings"
)

func xlsxPosition(ref string) (row, col int, err error) {
	i := 0
	for i < len(ref) && ref[i] >= 'A' && ref[i] <= 'Z' && i < 3 {
		col = col*26 + int(ref[i]-'A') + 1
		i++
	}
	row, err = strconv.Atoi(ref[i:])
	if err != nil || col < 1 || col > 16384 || row < 1 || row > 1048576 || ref[i] < '1' || ref[i] > '9' {
		return 0, 0, fmt.Errorf("некорректный адрес ячейки %q", ref)
	}
	return row, col, nil
}

func xlsxRef(row, col int) string {
	var b [3]byte
	i := len(b)
	for col > 0 {
		col--
		i--
		b[i] = byte(col%26) + 'A'
		col /= 26
	}
	return string(b[i:]) + strconv.Itoa(row)
}

func (p *xlsxPackage) expand(ref string, visit func(row, col int, anchor bool) error) error {
	first, last, ok := strings.Cut(ref, ":")
	if !ok {
		last = first
	}
	top, left, err := xlsxPosition(first)
	if err != nil {
		return err
	}
	bottom, right, err := xlsxPosition(last)
	if err != nil {
		return err
	}
	if bottom < top || right < left || int64(bottom-top+1)*int64(right-left+1) > int64(p.ranges) {
		return fmt.Errorf("неверный или слишком большой диапазон %q", ref)
	}
	p.ranges -= (bottom - top + 1) * (right - left + 1)
	for row := top; row <= bottom; row++ {
		for col := left; col <= right; col++ {
			if err := visit(row, col, row == top && col == left); err != nil {
				return err
			}
		}
	}
	return nil
}

func (p *xlsxPackage) put(s *Sheet, row, col int, value string) error {
	if value == "" {
		return nil
	}
	p.textBytes -= len(value)
	if p.textBytes < 0 {
		return errors.New("слишком большой объём значений ячеек")
	}
	values := s.Rows[row]
	if n := col - len(values); n > 0 {
		p.slots -= n
		if p.slots < 0 {
			return errors.New("слишком много ячеек")
		}
		values = append(values, make([]string, n)...)
	}
	values[col-1] = value
	s.Rows[row] = values
	return nil
}

type xlsxCell struct {
	Ref     string     `xml:"r,attr"`
	Type    string     `xml:"t,attr"`
	Value   *string    `xml:"v"`
	Inline  richString `xml:"is"`
	Formula *struct {
		Ref string `xml:"ref,attr"`
	} `xml:"f"`
}

func (p *xlsxPackage) readCell(s *Sheet, row, col int, c xlsxCell) error {
	value := ""
	if c.Value != nil {
		value = *c.Value
	}
	if c.Formula != nil {
		s.Formulas[c.Ref] = true
		if c.Value == nil || c.Type == "e" || value == "" && c.Type != "str" {
			s.Missing = append(s.Missing, c.Ref)
		}
		if c.Formula.Ref != "" {
			// A dynamic array stores a single formula and ordinary cached spill cells.
			err := p.expand(c.Formula.Ref, func(r, k int, _ bool) error { s.Formulas[xlsxRef(r, k)] = true; return nil })
			if err != nil {
				return err
			}
		}
	}
	switch c.Type {
	case "inlineStr":
		value = c.Inline.value()
	case "s":
		i, err := strconv.Atoi(value)
		if err != nil || i < 0 || i >= len(p.shared) {
			return fmt.Errorf("%s: неверная ссылка на строку", c.Ref)
		}
		value = p.shared[i]
	case "e":
		value = ""
	}
	return p.put(s, row, col, value)
}

// Excel sometimes writes a formatted tail extending to the final row. Fast
// path only for a verified sequence of empty, height-only elements. Earlier
// byte offsets stay identical, and the original bytes remain available on save.
func xlsxSheetReader(data []byte, edits map[int]*xlsxRowEdit) io.Reader {
	full := bytes.NewReader(data)
	if len(data) < 1<<20 {
		return full
	}
	begin, end := bytes.LastIndex(data, []byte("</row>")), bytes.LastIndex(data, []byte("</sheetData>"))
	if begin < 0 || end-begin < 1<<20 {
		return full
	}
	begin += len("</row>")
	tail := data[begin:end]
	for len(tail) > 0 {
		var ok bool
		tail, ok = bytes.CutPrefix(tail, []byte(`<row r="`))
		if !ok {
			return full
		}
		num := 0
		for len(tail) > 0 && tail[0] >= '0' && tail[0] <= '9' && num <= 1048576 {
			num = num*10 + int(tail[0]-'0')
			tail = tail[1:]
		}
		if num < 1 || num > 1048576 || len(edits) > 0 && edits[num] != nil {
			return full
		}
		tail, ok = bytes.CutPrefix(tail, []byte(`" ht="`))
		if !ok {
			return full
		}
		for len(tail) > 0 && (tail[0] >= '0' && tail[0] <= '9' || tail[0] == '.') {
			tail = tail[1:]
		}
		tail, ok = bytes.CutPrefix(tail, []byte(`" customHeight="1"/>`))
		if !ok {
			return full
		}
	}
	return io.MultiReader(bytes.NewReader(data[:begin]), bytes.NewReader(data[end:]))
}

func xlsxAttr(start xml.StartElement, key string) string {
	for _, a := range start.Attr {
		if a.Name.Local == key && a.Name.Space == "" {
			return a.Value
		}
	}
	return ""
}

func (p *xlsxPackage) readSheet(name string, changes map[string]string) (*Sheet, []byte, error) {
	data, err := p.part(p.sheets[name], maxXLSXPart)
	if err != nil {
		return nil, nil, err
	}
	s := &Sheet{Name: name, Rows: map[int][]string{}, Formulas: map[string]bool{}}
	edits, err := planXLSXRows(changes)
	if err != nil {
		return nil, nil, err
	}
	d := newXLSXDecoder(xlsxSheetReader(data, edits))
	inData, hasData := false, false
	row := 0
	for {
		token, err := d.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, nil, err
		}
		switch el := token.(type) {
		case xml.StartElement:
			switch el.Name.Local {
			case "sheetData":
				if hasData {
					return nil, nil, errors.New("повторный блок sheetData")
				}
				inData = true
				hasData = true
			case "row":
				if !inData {
					continue
				}
				next := row + 1
				if id := xlsxAttr(el, "r"); id != "" {
					next, err = strconv.Atoi(id)
				}
				if err != nil || next <= row || next > 1048576 {
					return nil, nil, errors.New("неверный номер строки")
				}
				row = next
				if err := p.readRow(d, s, row, edits[row]); err != nil {
					return nil, nil, err
				}
				if hidden := xlsxAttr(el, "hidden"); (hidden == "1" || hidden == "true") && len(s.Rows[row]) > 0 {
					s.Hidden++
				}
			case "mergeCell":
				var label string
				err = p.expand(xlsxAttr(el, "ref"), func(r, k int, anchor bool) error {
					if anchor {
						if len(s.Rows[r]) >= k {
							label = s.Rows[r][k-1]
						}
						return nil
					}
					if _, edited := changes[xlsxRef(r, k)]; edited {
						return errors.New("запись внутрь объединённой области запрещена")
					}
					return p.put(s, r, k, label)
				})
				if err != nil {
					return nil, nil, err
				}
			}
		case xml.EndElement:
			if el.Name.Local == "sheetData" {
				inData = false
			}
		}
	}
	if !hasData {
		return nil, nil, errors.New("отсутствует таблица ячеек")
	}
	if len(edits) == 0 {
		return s, nil, nil
	}
	for ref := range changes {
		if s.Formulas[ref] {
			return nil, nil, fmt.Errorf("нельзя менять результат формулы %s", ref)
		}
	}
	patched, err := patchXLSXRows(data, edits)
	return s, patched, err
}

func (p *xlsxPackage) readRow(d *xlsxDecoder, s *Sheet, row int, edit *xlsxRowEdit) error {
	col := 0
	if edit != nil {
		edit.start = int(d.raw.InputOffset())
	}
	for {
		pos := int(d.raw.InputOffset())
		token, err := d.Token()
		if err != nil {
			return err
		}
		switch el := token.(type) {
		case xml.EndElement:
			return nil
		case xml.StartElement:
			if el.Name.Local != "c" {
				if err := d.Skip(); err != nil {
					return err
				}
				continue
			}
			var c xlsxCell
			if err := d.DecodeElement(&c, &el); err != nil {
				return err
			}
			if c.Ref == "" {
				c.Ref = xlsxRef(row, col+1)
			}
			r, k, err := xlsxPosition(c.Ref)
			if err != nil || r != row || k <= col {
				return fmt.Errorf("некорректный адрес %q в строке %d", c.Ref, row)
			}
			col = k
			if err := p.readCell(s, row, col, c); err != nil {
				return err
			}
			if edit != nil {
				edit.cells = append(edit.cells, xlsxSpan{col: col, start: pos, end: int(d.raw.InputOffset()), numeric: (c.Type == "" || c.Type == "n") && c.Value != nil})
			}
		}
	}
}
