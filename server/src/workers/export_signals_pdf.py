"""Render bounded, literal signal-table data to a PDF without browser/network."""
import json
import sys
import fitz

def render(payload):
    headers, rows = payload["headers"], payload["rows"]
    if not 1 <= len(headers) <= 10 or len(rows) > 10000:
        raise ValueError("Invalid table size")
    font=fitz.Font("cjk")
    paper=fitz.paper_rect("a4-l")
    width=(paper.width-70)/len(headers)
    doc=fitz.open()
    page=None
    y=0
    def lines(value):
        value="" if value is None else str(value)
        result=[]
        for paragraph in value.splitlines() or [""]:
            line=""
            for char in paragraph:
                if font.text_length(line+char,fontsize=10)>width-8 and line:
                    result.append(line)
                    line=""
                line+=char
            result.append(line)
        return result
    def draw_text(x,y,text,size=10):
        tw=fitz.TextWriter(page.rect)
        tw.append((x,y),text,font=font,fontsize=size)
        tw.write_text(page)
    def layout(row):
        if len(row)!=len(headers): raise ValueError("Invalid row width")
        values=[lines(v) for v in row]
        return values, max(map(len,values))*14+8
    def draw_row(values,height,header=False):
        nonlocal y
        for col,value in enumerate(values):
            x=35+col*width
            page.draw_rect(fitz.Rect(x,y,x+width,y+height),color=(.6,.6,.6),fill=(.92,.92,.92) if header else None,width=.5)
            for i,line in enumerate(value):
                if line: draw_text(x+4,y+13+14*i,line)
        y+=height
    head,hh=layout(headers)
    def next_page():
        nonlocal page,y
        if len(doc)>=1000: raise ValueError("Page limit exceeded")
        page=doc.new_page(width=paper.width,height=paper.height)
        draw_text(35,45,"Экспорт сигналов устройств",16)
        y=60
        draw_row(head,hh,True)
    try:
        next_page()
        for row in rows:
            values,height=layout(row)
            if height>paper.height-95-hh: raise ValueError("A row does not fit on a page")
            if y+height>paper.height-35: next_page()
            draw_row(values,height)
        return doc.tobytes(garbage=4,deflate=True)
    finally:
        doc.close()

if __name__=="__main__":
    raw=sys.stdin.buffer.read(16*1024*1024+1)
    if len(raw)>16*1024*1024:
        raise ValueError("Payload too large")
    sys.stdout.buffer.write(render(json.loads(raw)))
