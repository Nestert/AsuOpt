package api

import (
	"reflect"
	"testing"
)

func TestPDFTagSearchPages(t *testing.T) {
	pdf := extractedPDF{PageCount: 4, Pages: []extractedPage{
		{1, "Шкаф: XT\u00ad012.\nXT-012"},
		{2, "XT-0120 (ХТ-012) XT-012-A"},
		{3, " \n"},
		{4, "(XT-012), см. схему."},
	}}
	got, ok := pdfTagPages(pdf, "xt-012")
	if !ok || !reflect.DeepEqual(got.Pages, []int{1, 4}) || !reflect.DeepEqual(got.UnreadablePages, []int{3}) {
		t.Fatalf("bad target or text coverage: %+v, %v", got, ok)
	}
	got, ok = pdfTagPages(pdf, "хт-012")
	if !ok || !reflect.DeepEqual(got.Pages, []int{2}) {
		t.Fatalf("Cyrillic tag lost: %+v", got)
	}
	got, ok = pdfTagPages(pdf, "not-present")
	if !ok || got.Pages == nil || len(got.Pages) != 0 {
		t.Fatalf("empty result: %+v", got)
	}
	if _, ok := pdfTagPages(extractedPDF{}, "XT-012"); ok {
		t.Fatal("cannot search failed extraction")
	}
	if _, ok := pdfTagPages(extractedPDF{PageCount: 2, Pages: []extractedPage{{1, "XT-012"}, {1, "dup"}}}, "XT-012"); ok {
		t.Fatal("cannot treat duplicate page numbers as a complete extraction")
	}
}
