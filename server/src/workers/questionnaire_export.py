"""Literal, bounded questionnaire PDF/DOCX generation; no database access."""
import io
import json
import sys
import zipfile
import xml.etree.ElementTree as ET
import fitz

LABELS = {'kip': {'section': 'Секция', 'unitArea': 'Установка/Зона', 'manufacturer': 'Производитель', 'article': 'Артикул', 'measureUnit': 'Единица измерения', 'scale': 'Шкала', 'note': 'Примечание', 'docLink': 'Ссылка на документацию', 'responsibilityZone': 'Зона ответственности', 'connectionScheme': 'Схема подключения', 'power': 'Питание', 'plc': 'ПЛК', 'exVersion': 'Ex-версия', 'environmentCharacteristics': 'Характеристики окружающей среды', 'signalPurpose': 'Назначение сигнала', 'controlPoints': 'Контрольные точки', 'completeness': 'Комплектность', 'measuringLimits': 'Пределы измерений'}, 'zra': {'unitArea': 'Установка/Зона', 'designType': 'Тип конструкции', 'valveType': 'Тип клапана', 'actuatorType': 'Тип привода', 'pipePosition': 'Положение трубы', 'nominalDiameter': 'Номинальный диаметр', 'pressureRating': 'Номинальное давление', 'pipeMaterial': 'Материал трубы', 'medium': 'Среда', 'positionSensor': 'Датчик положения', 'solenoidType': 'Тип соленоида', 'emergencyPosition': 'Аварийное положение', 'controlPanel': 'Панель управления', 'airConsumption': 'Расход воздуха', 'connectionSize': 'Размер соединения', 'fittingsCount': 'Количество фитингов', 'tubeDiameter': 'Диаметр трубы', 'limitSwitchType': 'Тип концевого выключателя', 'positionerType': 'Тип позиционера', 'deviceDescription': 'Описание устройства', 'category': 'Категория', 'plc': 'ПЛК', 'exVersion': 'Ex-версия', 'operation': 'Управление', 'note': 'Примечание'}}
EXCLUDED={"id","deviceReferenceId","createdAt","updatedAt"}
MAIN={"deviceType":"Тип устройства","description":"Описание","systemCode":"Код системы","parentSystem":"Родительская система","plcType":"Тип ПЛК","exVersion":"Ex-версия"}

def value(v):
    if v is True: return "true"
    if v is False: return "false"
    if v is None: return ""
    if isinstance(v,(list,dict)): return json.dumps(v,ensure_ascii=False,separators=(",",":"))
    return str(v)

def paragraphs(devices):
    if not isinstance(devices,list) or len(devices)>1000: raise ValueError("Invalid devices")
    result=[("Title","Опросный лист для закупки оборудования")]
    for i,item in enumerate(devices,1):
        d=item["device"]
        if not isinstance(d,dict): raise ValueError("Invalid device")
        result.append(("Heading1",f"Устройство {i}: {value(d.get('posDesignation') or d.get('equipmentCode') or '')}"))
        for key,label in MAIN.items():
            v=d.get(key)
            result.append(("",label+": "+("Н/Д" if v is None or v=="" else value(v))))
        for key in ("kip","zra"):
            spec=item.get(key)
            if spec is None: continue
            if not isinstance(spec,dict): raise ValueError("Invalid specification")
            result.append(("Heading2","Технические данные "+key.upper().replace("KIP","КИП").replace("ZRA","ЗРА")+":"))
            for field,v in spec.items():
                if field not in EXCLUDED and v is not None and v!="":
                    result.append(("",LABELS[key].get(field,field)+": "+value(v)))
            break
    if len(result)>20000 or sum(len(t) for _,t in result)>2_000_000: raise ValueError("Too much data")
    return result

def render_pdf(lines):
    font=fitz.Font("cjk")
    paper=fitz.paper_rect("a4")
    doc=fitz.open()
    page=None
    y=0
    try:
        for style,text in lines:
            size={"Title":17,"Heading1":14,"Heading2":12}.get(style,10)
            step=size+5
            for paragraph in text.splitlines() or [""]:
                line=""
                wrapped=[]
                for char in paragraph:
                    if font.text_length(line+char,fontsize=size)>paper.width-80 and line:
                        wrapped.append(line);line=""
                    line+=char
                wrapped.append(line)
                for line in wrapped:
                    if page is None or y+step>paper.height-40:
                        if len(doc)>=1000: raise ValueError("Too many pages")
                        page=doc.new_page(width=paper.width,height=paper.height);y=40
                    tw=fitz.TextWriter(page.rect)
                    tw.append((40,y+size),line,font=font,fontsize=size)
                    tw.write_text(page)
                    y+=step
            y+=4 if style else 1
        return doc.tobytes(garbage=4,deflate=True)
    finally:
        doc.close()

W="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
def render_word(lines):
    ET.register_namespace("w",W)
    root=ET.Element("{"+W+"}document")
    body=ET.SubElement(root,"{"+W+"}body")
    for style,text in lines:
        p=ET.SubElement(body,"{"+W+"}p")
        if style:
            prop=ET.SubElement(p,"{"+W+"}pPr")
            ET.SubElement(prop,"{"+W+"}pStyle",{"{"+W+"}val":style})
        for i,line in enumerate(text.splitlines() or [""]):
            r=ET.SubElement(p,"{"+W+"}r")
            if i: ET.SubElement(r,"{"+W+"}br")
            t=ET.SubElement(r,"{"+W+"}t",{"{http://www.w3.org/XML/1998/namespace}space":"preserve"})
            t.text="".join(c for c in line if ord(c)>=32 or c=="\t")
    ET.SubElement(body,"{"+W+"}sectPr")
    buf=io.BytesIO()
    with zipfile.ZipFile(buf,"w",zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml",'<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
        z.writestr("_rels/.rels",'<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
        z.writestr("word/document.xml",ET.tostring(root,encoding="utf-8",xml_declaration=True))
    return buf.getvalue()

if __name__=="__main__":
    raw=sys.stdin.buffer.read(2*1024*1024+1)
    if len(raw)>2*1024*1024: raise ValueError("Payload too large")
    payload=json.loads(raw)
    lines=paragraphs(payload["devices"])
    format=payload["format"]
    if format not in ("word","pdf"): raise ValueError("Unsupported format")
    sys.stdout.buffer.write(render_pdf(lines) if format=="pdf" else render_word(lines))
