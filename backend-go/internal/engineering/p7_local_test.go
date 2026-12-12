package engineering

import (
	"maps"
	"os"
	"testing"
)

// The source workbook stays outside the repository. Only check reference
// totals and diagnostic counts, never write plant data to test logs.
func TestP7LocalWorkbook(t *testing.T) {
	filename := os.Getenv("ASUOPT_P7_TEST_FILE")
	if filename == "" {
		t.Skip("set ASUOPT_P7_TEST_FILE for read-only reconciliation")
	}
	raw, err := os.ReadFile(filename)
	if err != nil {
		t.Fatal(err)
	}
	b, err := ReadBook(raw)
	if err != nil {
		t.Fatal(err)
	}
	p, err := ParseP7(b)
	if err != nil {
		t.Fatal(err)
	}
	owners, groups := map[string]bool{}, map[string]bool{}
	types, issues := map[string]int{}, map[string]int{}
	for _, s := range p.Signals {
		owners[s.Owner] = true
		types[s.Type]++
	}
	for _, d := range p.Definitions {
		groups[d.Group] = true
	}
	for _, pr := range p.Problems {
		issues[pr.Code]++
	}
	cabinets := Summarize(p.Signals, p.Reserve)
	if len(p.Equipment) != 579 || len(owners) != 362 || len(groups) != 24 || len(p.Definitions) != 168 || len(p.Signals) != 1315 || len(cabinets) != 15 || p.Reserve != 20 {
		t.Errorf("equipment %d owners %d groups %d definitions %d signals %d cabinets %d reserve %d", len(p.Equipment), len(owners), len(groups), len(p.Definitions), len(p.Signals), len(cabinets), p.Reserve)
	}
	if !maps.Equal(types, map[string]int{"DI": 650, "DO": 212, "AI": 337, "AO": 107, "NET": 9}) {
		t.Errorf("types %v", types)
	}
	if !maps.Equal(issues, map[string]int{"duplicate_tag": 12, "missing_group": 2, "count_mismatch": 56}) {
		t.Errorf("problems %v", issues)
	}
}
