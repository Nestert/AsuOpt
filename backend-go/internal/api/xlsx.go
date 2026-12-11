package api

import (
 "archive/zip"
 "bytes"
 "encoding/xml"
 "fmt"
 "strconv"
 "strings"
)

type sheetColumn struct{Header string; Width int}

func xmlText(s string)string{
 var b bytes.Buffer
 // XML 1.0 excludes most control characters. Excel text cells are never formulas.
 s=strings.Map(func(r rune)rune{if r==9||r==10||r==13||(r>=32&&r<=0xD7FF)||(r>=0xE000&&r<=0xFFFD)||(r>=0x10000&&r<=0x10FFFF){return r};return '\uFFFD'},s)
 _=xml.EscapeText(&b,[]byte(s));return b.String()
}
func excelCol(i int)string{var s string;for i++;i>0;i=(i-1)/26{s=string(rune('A'+(i-1)%26))+s};return s}
func makeXLSX(name string,columns []sheetColumn,records [][]any,filter bool)([]byte,error){
 return buildWorkbook(name,columns,records,filter,false)
}

type workbookPart struct{name,body string}
func buildWorkbook(name string,columns []sheetColumn,records [][]any,filter,tia bool)([]byte,error){
 if len(columns)<1||len(columns)>16384||len(records)>1048575{return nil,fmt.Errorf("worksheet limits exceeded")}
 const mainNS="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
 const relNS="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
 var sheet strings.Builder
 sheet.WriteString(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="`+mainNS+`"><cols>`)
 for i,c:=range columns{fmt.Fprintf(&sheet,`<col min="%d" max="%d" width="%d" customWidth="1"/>`,i+1,i+1,c.Width)}
 sheet.WriteString("</cols><sheetData>")
 row:=func(n int,values []any,header bool){
  if header{fmt.Fprintf(&sheet,`<row r="%d" s="1" customFormat="1">`,n)}else{fmt.Fprintf(&sheet,`<row r="%d">`,n)}
  for i,v:=range values{
   if v==nil{continue};ref:=excelCol(i)+strconv.Itoa(n);style:="";if header{style=` s="1"`}
   switch x:=v.(type){
   case bool:fmt.Fprintf(&sheet,`<c r="%s"%s t="b"><v>%d</v></c>`,ref,style,map[bool]int{false:0,true:1}[x])
   case int64:fmt.Fprintf(&sheet,`<c r="%s"%s><v>%d</v></c>`,ref,style,x)
   case int:fmt.Fprintf(&sheet,`<c r="%s"%s><v>%d</v></c>`,ref,style,x)
   default:fmt.Fprintf(&sheet,`<c r="%s"%s t="inlineStr"><is><t xml:space="preserve">%s</t></is></c>`,ref,style,xmlText(fmt.Sprint(x)))
   }
  }
  sheet.WriteString("</row>")
 }
 headers:=make([]any,len(columns));for i,c:=range columns{headers[i]=c.Header};row(1,headers,true)
 for i,record:=range records{if len(record)!=len(columns){return nil,fmt.Errorf("invalid row width")};row(i+2,record,false)}
 sheet.WriteString("</sheetData>")
 if filter{fmt.Fprintf(&sheet,`<autoFilter ref="A1:%s1"/>`,excelCol(len(columns)-1))}
 sheet.WriteString("</worksheet>")
 files:=[]workbookPart{
  {"[Content_Types].xml",`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`},
  {"_rels/.rels",`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="`+relNS+`/officeDocument" Target="xl/workbook.xml"/></Relationships>`},
  {"xl/workbook.xml",`<workbook xmlns="`+mainNS+`" xmlns:r="`+relNS+`"><sheets><sheet name="`+xmlText(name)+`" sheetId="1" r:id="rId1"/></sheets></workbook>`},
  {"xl/_rels/workbook.xml.rels",`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="`+relNS+`/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="`+relNS+`/styles" Target="styles.xml"/></Relationships>`},
  {"xl/styles.xml",`<styleSheet xmlns="`+mainNS+`"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf fontId="0" fillId="0" borderId="0" xfId="0"/><xf fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf></cellXfs></styleSheet>`},
  {"xl/worksheets/sheet1.xml",sheet.String()},
 }
 if tia { files=addTiaMetadata(files) }
 var b bytes.Buffer;z:=zip.NewWriter(&b)
 for _,f:=range files{w,e:=z.Create(f.name);if e!=nil{return nil,e};if _,e=w.Write([]byte(f.body));e!=nil{return nil,e}}
 if e:=z.Close();e!=nil{return nil,e};return b.Bytes(),nil
}
