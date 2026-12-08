package api

import (
 "archive/zip"
 "bytes"
 "encoding/xml"
 "io"
 "strings"
 "testing"
)

func TestExcelColumnNames(t *testing.T) {
 for index, want := range map[int]string{0:"A",25:"Z",26:"AA",51:"AZ",52:"BA",701:"ZZ",702:"AAA",16383:"XFD"} {
  if got := excelCol(index); got != want { t.Errorf("column %d = %q, want %q",index,got,want) }
 }
}

func TestXLSXPackage(t *testing.T) {
 data,err:=makeXLSX("Сигналы & данные",[]sheetColumn{{"ID",10},{"Название",25},{"Пусто",15}},[][]any{{int64(12)," =A1 & < > ",nil},{-3,"строка\n\x01", "0"}},true)
 if err!=nil {t.Fatal(err)}
 z,err:=zip.NewReader(bytes.NewReader(data),int64(len(data)))
 if err!=nil {t.Fatal(err)}
 files:=map[string]string{}
 for _,f:=range z.File {
  r,err:=f.Open();if err!=nil {t.Fatal(err)}
  b,err:=io.ReadAll(r);closeErr:=r.Close();if err!=nil {t.Fatal(err)};if closeErr!=nil {t.Fatal(closeErr)}
  d:=xml.NewDecoder(bytes.NewReader(b))
  for { _,err:=d.Token();if err==io.EOF {break};if err!=nil {t.Fatalf("%s: %v",f.Name,err)} }
  files[f.Name]=string(b)
 }
 for _,name:=range []string{"[Content_Types].xml","_rels/.rels","xl/workbook.xml","xl/_rels/workbook.xml.rels","xl/styles.xml","xl/worksheets/sheet1.xml"} {if _,ok:=files[name];!ok {t.Errorf("missing %s",name)}}
 sheet:=files["xl/worksheets/sheet1.xml"]
 for _,want:=range []string{`<row r="1" s="1" customFormat="1">`,`<c r="A2"><v>12</v></c>`,`<c r="B2" t="inlineStr"><is><t xml:space="preserve"> =A1 &amp; &lt; &gt; </t>`,`<c r="A3"><v>-3</v></c>`,`<c r="C3" t="inlineStr">`,`<autoFilter ref="A1:C1"/>`,"�"} {if !strings.Contains(sheet,want){t.Errorf("missing %q in sheet",want)}}
 if strings.Contains(sheet,`r="C2"`)||strings.Contains(sheet,"<f>"){t.Fatal("null cell emitted or formula created")}
 if !strings.Contains(files["xl/workbook.xml"],"Сигналы &amp; данные"){t.Fatal("sheet name not escaped")}
}

func TestXLSXRejectsInvalidDimensions(t *testing.T) {
 if _,err:=makeXLSX("test",nil,nil,false);err==nil{t.Fatal("accepted zero columns")}
 if _,err:=makeXLSX("test",[]sheetColumn{{"A",10}},[][]any{{1,2}},false);err==nil{t.Fatal("accepted mismatched record width")}
 if _,err:=makeXLSX("test",make([]sheetColumn,16385),nil,false);err==nil{t.Fatal("accepted too many columns")}
 data,err:=makeXLSX("test",[]sheetColumn{{"A",10}},nil,false);if err!=nil{t.Fatal(err)}
 if len(data)==0{t.Fatal("empty workbook")}
}
