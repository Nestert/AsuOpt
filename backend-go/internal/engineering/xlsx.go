package engineering

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"path"
	"strings"
)

// Limits include the P7 workbook's two 45 MB sheets of mostly empty rows.
// Bound logical size separately: a few sparse cells can otherwise force huge slices.
const (
	maxXLSXSize     = 32 << 20
	maxXLSXPart     = 64 << 20
	maxXLSXExpanded = 160 << 20
)

type xlsxPackage struct {
	zip                      *zip.Reader
	files                    map[string]*zip.File
	shared                   []string
	names                    []string
	sheets                   map[string]string
	slots, ranges, textBytes int
}

// Apply limits to all tokens, including nested elements consumed internally
// by encoding/xml's DecodeElement and Skip. The raw stream tracks byte offsets
// for edits while the outer decoder validates nesting and resolves namespaces.
type xlsxTokens struct {
	raw   *xml.Decoder
	depth int
}

func (t *xlsxTokens) Token() (xml.Token, error) {
	tok, err := t.raw.RawToken()
	switch el := tok.(type) {
	case xml.StartElement:
		t.depth++
		if t.depth > 64 || len(el.Attr) > 256 {
			return nil, errors.New("XLSX: слишком сложная структура XML")
		}
	case xml.EndElement:
		t.depth--
	}
	return tok, err
}

type xlsxDecoder struct {
	*xml.Decoder
	raw *xml.Decoder
}

func newXLSXDecoder(r io.Reader) *xlsxDecoder {
	raw := xml.NewDecoder(r)
	return &xlsxDecoder{xml.NewTokenDecoder(&xlsxTokens{raw: raw}), raw}
}

func (p *xlsxPackage) part(name string, limit uint64) ([]byte, error) {
	f := p.files[name]
	if f == nil || f.UncompressedSize64 > limit {
		return nil, fmt.Errorf("XLSX: отсутствует или слишком велика часть %q", name)
	}
	r, err := f.Open()
	if err != nil {
		return nil, err
	}
	defer r.Close()
	data := make([]byte, int(f.UncompressedSize64))
	if _, err := io.ReadFull(r, data); err != nil {
		return nil, err
	}
	// Force CRC and length validation even when ReadFull filled its last byte.
	if n, err := r.Read(make([]byte, 1)); n != 0 || err != io.EOF {
		return nil, fmt.Errorf("XLSX: повреждена часть %q", name)
	}
	if bytes.Contains(data, []byte("<!DOCTYPE")) {
		return nil, errors.New("XLSX: DTD запрещён")
	}
	return data, nil
}

type richString struct {
	Text string `xml:"t"`
	Runs []struct {
		Text string `xml:"t"`
	} `xml:"r"`
}

func (r richString) value() string {
	if len(r.Runs) == 0 {
		return r.Text
	}
	var b strings.Builder
	b.WriteString(r.Text)
	for _, run := range r.Runs {
		b.WriteString(run.Text)
	}
	return b.String()
}

func (p *xlsxPackage) readStrings(name string) error {
	data, err := p.part(name, 16<<20)
	if err != nil {
		return err
	}
	d := newXLSXDecoder(bytes.NewReader(data))
	for {
		tok, err := d.Token()
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
		if start, ok := tok.(xml.StartElement); ok && start.Name.Local == "si" {
			if len(p.shared) >= 250000 {
				return errors.New("XLSX: слишком много строк в словаре")
			}
			var s richString
			if err := d.DecodeElement(&s, &start); err != nil {
				return err
			}
			p.shared = append(p.shared, s.value())
		}
	}
}

func openXLSX(raw []byte) (*xlsxPackage, error) {
	if len(raw) > maxXLSXSize {
		return nil, errors.New("XLSX: размер файла превышает 32 МБ")
	}
	z, err := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
	if err != nil {
		return nil, err
	}
	if len(z.File) > 2048 {
		return nil, errors.New("XLSX: слишком много частей")
	}
	p := &xlsxPackage{zip: z, files: map[string]*zip.File{}, sheets: map[string]string{}, slots: 2000000, ranges: 500000, textBytes: 64 << 20}
	var total, compressed uint64
	for _, f := range z.File {
		if f.UncompressedSize64 > maxXLSXPart || f.CompressedSize64 > uint64(len(raw)) {
			return nil, errors.New("XLSX: превышен размер части")
		}
		total += f.UncompressedSize64
		compressed += f.CompressedSize64
		if total > maxXLSXExpanded || compressed > uint64(len(raw)) {
			return nil, errors.New("XLSX: слишком большой архив")
		}
		if !fs.ValidPath(strings.TrimSuffix(f.Name, "/")) || strings.ContainsAny(f.Name, "\\:") || p.files[f.Name] != nil || f.Flags&1 != 0 {
			return nil, errors.New("XLSX: некорректная часть архива")
		}
		p.files[f.Name] = f
	}
	var rels struct {
		Entries []struct {
			ID     string `xml:"Id,attr"`
			Target string `xml:"Target,attr"`
			Type   string `xml:"Type,attr"`
			Mode   string `xml:"TargetMode,attr"`
		} `xml:"Relationship"`
	}
	data, err := p.part("xl/_rels/workbook.xml.rels", 1<<20)
	if err != nil {
		return nil, err
	}
	if err := newXLSXDecoder(bytes.NewReader(data)).Decode(&rels); err != nil {
		return nil, err
	}
	targets := map[string]string{}
	stringsFile := "xl/sharedStrings.xml"
	for _, rel := range rels.Entries {
		if rel.Mode == "External" {
			continue
		}
		target := path.Join("xl", rel.Target)
		if strings.HasPrefix(rel.Target, "/") {
			target = path.Clean(rel.Target[1:])
		}
		if strings.HasSuffix(rel.Type, "/sharedStrings") {
			stringsFile = target
		}
		if strings.HasSuffix(rel.Type, "/worksheet") || rel.Type == "" {
			if targets[rel.ID] != "" || !strings.HasPrefix(target, "xl/") {
				return nil, errors.New("XLSX: некорректная ссылка на лист")
			}
			targets[rel.ID] = target
		}
	}
	var workbook struct {
		Sheets []struct {
			Name string `xml:"name,attr"`
			ID   string `xml:"id,attr"`
		} `xml:"sheets>sheet"`
	}
	data, err = p.part("xl/workbook.xml", 1<<20)
	if err != nil {
		return nil, err
	}
	if err := newXLSXDecoder(bytes.NewReader(data)).Decode(&workbook); err != nil {
		return nil, err
	}
	used := map[string]bool{}
	for _, s := range workbook.Sheets {
		target := targets[s.ID]
		if s.Name == "" || p.sheets[s.Name] != "" || used[target] || p.files[target] == nil {
			return nil, fmt.Errorf("XLSX: неверная ссылка на лист %q", s.Name)
		}
		p.names = append(p.names, s.Name)
		p.sheets[s.Name] = target
		used[target] = true
	}
	if len(p.names) == 0 || len(p.names) > 128 {
		return nil, errors.New("XLSX: неверное число листов")
	}
	if p.files[stringsFile] != nil {
		if err := p.readStrings(stringsFile); err != nil {
			return nil, err
		}
	}
	return p, nil
}

// ReadBook preserves workbook order and Excel row numbers. It only consumes
// stored results, never evaluates formulas or opens external relationships.
func ReadBook(raw []byte) (*Book, error) {
	p, err := openXLSX(raw)
	if err != nil {
		return nil, err
	}
	book := &Book{}
	for _, name := range p.names {
		s, _, err := p.readSheet(name, nil)
		if err != nil {
			return nil, fmt.Errorf("лист %q: %w", name, err)
		}
		book.Sheets = append(book.Sheets, s)
	}
	return book, nil
}
