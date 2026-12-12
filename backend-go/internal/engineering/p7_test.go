package engineering

import (
	"strings"
	"testing"
)

func sampleP7() *Book {
	return &Book{Sheets: []*Sheet{
		{Name: "Оборудование", Rows: map[int][]string{
			1: {"Отд.", "Участок", "Узел", "Поз. СЦА", "Код обор. П7", "Полный код (П7)", "Источник", "Наименование", "Категория", "Группа сигналов"},
			3: {"08", "Линия", "", "1.4", "P", "08-P-K1-X", "", "Кран  1", "Арматура", "S", "PLC", "MCC", 20: "Уточнить", 21: "1", "0", "0", "0", "0"},
			5: {"08", "", "", "", "P", "08-P", "", "Узел", "", "—"},
		}},
		{Name: "Группы сигналов_архив", Rows: map[int][]string{2: {"S", "Лишний", "AO"}}},
		{Name: "Группы сигналов", Rows: map[int][]string{
			1: {"Код группы", "Наименование / сигнал", "Применение / тип"},
			3: {"S", "Группа", "Применение"},
			7: {"S", "Открыт", "DI", "<КИП>", "Open", "<отд>_<обор>_<КИП NN>_Open", " ", "Тест", 15: "Контакт", "Сверить"},
		}},
		{Name: "Сигналы (авто)", Rows: map[int][]string{
			2: {"08", "1.4", "P", "08-P-K1-X", "Кран 1", "PLC", "MCC", "S", "08_P_K1_X_Open", "DI_08_P_K1_X_Open", "Открыт", "DI", "Физ. (проводной)", "", "Тест", "Контакт", "Сверить", "08-P-K1-X"},
		}},
		{Name: "Сводка IO (авто)", Rows: map[int][]string{
			1: {"Резерв", "0.25"},
			4: {"PLC", 4: "1", "0", "0", "0", "1", "2", "0", "0", "0", "0", "1", "0", "0", "0"},
			5: {"ИТОГО", 4: "1", "0", "0", "0", "1", "2", "0", "0", "0", "0", "1", "0", "0", "0"},
		}},
	}}
}

func TestParseP7UsesActiveDefinitionsAndTracksOrigins(t *testing.T) {
	p, err := ParseP7(sampleP7())
	if err != nil {
		t.Fatal(err)
	}
	if len(p.Problems) != 0 || len(p.Equipment) != 2 || len(p.Definitions) != 1 || len(p.Signals) != 1 || p.Reserve != 25 {
		t.Fatalf("%+v", p)
	}
	e := p.Equipment[0]
	if e.Parent != "08-P" || p.Equipment[1].Parent != "" || e.Area != "Линия" || e.Status != "Уточнить" || e.Name != "Кран 1" {
		t.Fatalf("%+v", p.Equipment)
	}
	s := p.Signals[0]
	if s.Row != 2 || s.EquipmentRow != 3 || s.DefinitionRow != 7 || s.Owner != "08-P-K1-X" || s.Variable != "DI_08_P_K1_X_Open" || s.Note != "Сверить" {
		t.Fatalf("%+v", s)
	}
}

func TestP7ChecksAllSignalColumnsAndCabinetTotals(t *testing.T) {
	for i := 0; i < 18; i++ {
		b := sampleP7()
		b.Sheets[3].Rows[2][i] = "устарело"
		p, err := ParseP7(b)
		if err != nil || len(p.Problems) != 1 || p.Problems[0].Code != "cache_mismatch" || p.Problems[0].Row != 2 || p.Signals[0].Electrical != "08_P_K1_X_Open" {
			t.Fatalf("col %d: %v %+v", i, err, p)
		}
	}
	b := sampleP7()
	b.Sheets[4].Rows[5][14] = "100"
	b.Sheets[3].Rows[3] = []string{"лишняя строка"}
	b.Sheets[0].Rows[3][21] = "2"
	p, err := ParseP7(b)
	if err != nil {
		t.Fatal(err)
	}
	codes := map[string]int{}
	for _, pr := range p.Problems {
		codes[pr.Code] = pr.Row
	}
	if len(codes) != 3 || codes["summary_mismatch"] != 5 || codes["cache_mismatch"] != 3 || codes["count_mismatch"] != 3 {
		t.Fatal(p.Problems)
	}
}

func TestP7DetectsWhitespaceInCachedTagAndPreservesPosition(t *testing.T) {
	b := sampleP7()
	b.Sheets[0].Rows[3][3] = " 1.4 "
	b.Sheets[3].Rows[2][1] = " 1.4 "
	b.Sheets[3].Rows[2][8] += " "
	p, err := ParseP7(b)
	if err != nil {
		t.Fatal(err)
	}
	if p.Equipment[0].Position != " 1.4 " || len(p.Problems) != 1 || p.Problems[0].Code != "cache_mismatch" {
		t.Fatalf("%+v", p)
	}
}

func TestGeneratePreservesDuplicateTagsAndMissingGroups(t *testing.T) {
	eq := []Equipment{{Row: 2, Department: "01", Tag: "01-X", Group: "A"}, {Row: 4, Department: "01", Tag: "01-X-M", Group: "a"}, {Row: 5, Tag: "01-Y", Group: "Z"}, {Row: 6, Tag: "01-V", Group: "—"}}
	defs := []Definition{{Row: 4, Group: "A", Component: "B", Type: "DO", Template: "<отд>_<обор>_Run"}}
	s, problems := Generate(eq, defs)
	if len(s) != 2 || s[0].Variable != "DO_01_X_Run" || s[1].Variable != s[0].Variable || s[1].Owner != "01-X-M" || s[1].Component != "01-X-B" {
		t.Fatal(s)
	}
	codes := map[string]int{}
	for _, p := range problems {
		if p.Level != "warning" {
			t.Fatal(p)
		}
		codes[p.Code]++
	}
	if len(problems) != 2 || codes["duplicate_tag"] != 1 || codes["missing_group"] != 1 {
		t.Fatal(problems)
	}
}

func TestGenerateOmitsEmptyInstrumentAndNonPhysicalVariables(t *testing.T) {
	eq := []Equipment{{Row: 2, Department: "01", Tag: "01-X", Group: "N"}}
	defs := []Definition{{Group: "N", Type: "NET", Template: "<отд>_<обор>_<КИП NN>_Net"}, {Group: "N", Type: "VAR", Template: "<отд>_<обор>_Sum"}}
	s, p := Generate(eq, defs)
	if len(p) != 0 || len(s) != 2 || s[0].Electrical != "01_X_Net" || s[0].Variable != "" || s[0].Interface != "Modbus TCP / Ethernet" || s[1].Variable != "" || s[1].Interface != "Расчёт в ПЛК" {
		t.Fatal(s, p)
	}
}

func TestSummarizeRoundsEachTypeAndCabinetBeforeModuleSizing(t *testing.T) {
	signals := []Signal{{Type: "NET", Cabinet: "X"}, {Type: "DI"}, {Type: "DI", Cabinet: "B"}, {Type: "VAR", Cabinet: "B", Basis: "Типовой (уточнить)"}, {Type: "NET", Cabinet: "B", Basis: "Типовой (уточнить)"}}
	for k, n := range map[string]int{"DI": 17, "DO": 13, "AI": 7, "AO": 5} {
		for i := 0; i < n; i++ {
			signals = append(signals, Signal{Type: k, Cabinet: "A"})
		}
	}
	c := Summarize(signals, 20)
	if len(c) != 2 || c[0].Name != "A" || c[0].IO != [4]int{17, 13, 7, 5} || c[0].Reserved != [4]int{21, 16, 9, 6} || c[0].Modules != [4]int{2, 1, 2, 1} || c[1].Typical != 1 || c[1].Reserved[0] != 2 {
		t.Fatal(c)
	}
	if Summarize(signals, 0)[0].Modules != [4]int{1, 1, 1, 1} {
		t.Fatal("zero reserve")
	}
}

func TestP7RejectsAmbiguousEquipmentAndUnboundedExpansion(t *testing.T) {
	b := sampleP7()
	b.Sheets[0].Rows[5][5] = "08-P-K1-X"
	if _, err := ParseP7(b); err == nil {
		t.Fatal("duplicate ownership")
	}
	if _, err := ParseP7(&Book{}); err == nil {
		t.Fatal("missing input")
	}
	defs := make([]Definition, 201)
	eq := make([]Equipment, 100)
	for i := range defs {
		defs[i] = Definition{Group: "A", Type: "AI", Template: "a"}
	}
	for i := range eq {
		eq[i] = Equipment{Group: "A", Tag: "a"}
	}
	if s, p := Generate(eq, defs); len(s) > 0 || len(p) == 0 || p[0].Level != "error" {
		t.Fatal("unbounded expansion")
	}
	defs[0].Template = strings.Repeat("<обор>", 200)
	eq[0].Tag = "01-1234567890"
	if s, p := Generate(eq[:1], defs[:1]); len(s) > 0 || len(p) == 0 || p[0].Level != "error" {
		t.Fatal("unbounded substitution")
	}
}

func TestP7RejectsWrongColumnAndExcessiveSourceRows(t *testing.T) {
	b := sampleP7()
	header := b.Sheets[0].Rows[1]
	header[4], header[5] = header[5], header[4]
	if _, err := ParseP7(b); err == nil {
		t.Fatal("accepted swapped equipment code and tag columns")
	}
	b = sampleP7()
	for i := 10; i < 20011; i++ {
		b.Sheets[2].Rows[i] = []string{"S", "Группа", "Описание"}
	}
	if _, err := ParseP7(b); err == nil {
		t.Fatal("excessive input")
	}
}

func TestP7RejectsOversizedTextAfterTemplateExpansion(t *testing.T) {
	// A single shared definition with a long description can be reused
	// thousands of times and exceed the memory budget during serialization.
	defs := []Definition{{Row: 2, Group: "A", Type: "AI", Template: "<обор>", Description: strings.Repeat("a", 32767)}}
	eq := make([]Equipment, 1200)
	for i := range eq {
		eq[i] = Equipment{Row: i + 2, Tag: "01-P", Group: "A"}
	}
	if signals, issues := Generate(eq, defs); len(signals) != 0 || len(issues) == 0 || issues[0].Code != "signal_limit" {
		t.Fatal("unchecked repeated text")
	}
}

func TestP7MissingOrInvalidCachedOutputStillGenerates(t *testing.T) {
	b := sampleP7()
	b.Sheets[3].Rows = nil
	b.Sheets[4].Rows = map[int][]string{1: {"Резерв", "NaN"}}
	p, err := ParseP7(b)
	if err != nil {
		t.Fatal(err)
	}
	if len(p.Signals) != 1 || p.Reserve != 20 || len(p.Problems) != 3 {
		t.Fatalf("%+v", p)
	}
}
