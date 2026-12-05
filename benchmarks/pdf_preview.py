"""Synthetic PDF benchmark; no production files. Run python3 benchmarks/pdf_preview.py."""
import hashlib
import json
import math
import os
from pathlib import Path
import random
import resource
import statistics
import subprocess
import sys
import tempfile
import time

import fitz

ROOT = Path(__file__).resolve().parents[1]
WORKER = ROOT / "server/src/workers/render_pdf_page.py"

def sample_stats(samples):
    s=sorted(samples)
    return {"n":len(s),"p50":round(statistics.median(s),2),"p95":round(s[math.ceil(len(s)*.95)-1],2),
            "min":round(s[0],2),"max":round(s[-1],2)}

def fixture(path,mm_width,mm_height,items=900):
    rng=random.Random(7)
    doc=fitz.open()
    p=doc.new_page(width=mm_width*72/25.4,height=mm_height*72/25.4)
    w,h=p.rect.width,p.rect.height
    for i in range(items):
        x=rng.uniform(20,w-120);y=rng.uniform(20,h-25)
        p.draw_rect(fitz.Rect(x,y,x+60,y+17),color=(0,0,0),width=.5)
        p.draw_line((x+60,y+8),(min(w-10,x+90),y+8),color=(0,0,0),width=.5)
        p.insert_text((x+2,y+10),f"XT-{i:04d}",fontsize=7.1)
    doc.save(path,garbage=4,deflate=True);doc.close()

def measure(path,zoom,reps=7):
    source_hash=hashlib.sha256(path.read_bytes()).hexdigest()
    totals=[];worker_io=[];open_ms=[];raster_ms=[];png_ms=[];direct_validate=[];subprocess_validate=[];png_bytes=0;dimensions=None
    out=path.with_suffix(".png")
    for _ in range(reps):
        t=time.perf_counter()
        subprocess.run([sys.executable,str(WORKER),str(path),"1",str(out),str(zoom)],check=True,capture_output=True)
        totals.append((time.perf_counter()-t)*1000)
        t=time.perf_counter();data=out.read_bytes();out.unlink();worker_io.append((time.perf_counter()-t)*1000)
        png_bytes=len(data)
        t=time.perf_counter();doc=fitz.open(path);pg=doc[0];rect=pg.rect;open_ms.append((time.perf_counter()-t)*1000)
        scale=min(6,min(6600,2200*zoom/100)/max(rect.width,rect.height),math.sqrt(24_000_000/(rect.width*rect.height)))
        t=time.perf_counter();pix=pg.get_pixmap(matrix=fitz.Matrix(scale,scale),alpha=False);raster_ms.append((time.perf_counter()-t)*1000)
        t=time.perf_counter();direct_png=pix.tobytes("png");png_ms.append((time.perf_counter()-t)*1000);dimensions=[pix.width,pix.height]
        assert hashlib.sha256(data).digest()==hashlib.sha256(direct_png).digest(),"Worker raster differs"
        del pix,direct_png,data;doc.close()
        t=time.perf_counter()
        with fitz.open(path) as f:
            assert not f.needs_pass and len(f)>=1 and f[0].rect.width>0
        direct_validate.append((time.perf_counter()-t)*1000)
        t=time.perf_counter()
        subprocess.run([sys.executable,"-c","import fitz,sys; d=fitz.open(sys.argv[1]); assert d.is_pdf and not d.needs_pass and len(d)>=1 and d[0].rect.width>0; d.close()",str(path)],check=True,capture_output=True)
        subprocess_validate.append((time.perf_counter()-t)*1000)
    assert hashlib.sha256(path.read_bytes()).hexdigest()==source_hash
    return {"dimensions":dimensions,"pngBytes":png_bytes,"rawRgbBytes":dimensions[0]*dimensions[1]*3,
            "workerMs":sample_stats(totals),"readDeleteMs":sample_stats(worker_io),"openPageMs":sample_stats(open_ms),
            "rasterMs":sample_stats(raster_ms),"pngEncodeMs":sample_stats(png_ms),
            "validatePageInProcessMs":sample_stats(direct_validate),"validatePageSubprocessMs":sample_stats(subprocess_validate)}

def main():
    result={"python":sys.version.split()[0],"pymupdf":fitz.__version__,"fixtureItems":900,"samples":{}}
    with tempfile.TemporaryDirectory(prefix="asu-pdf-bench-") as d:
        for name,w,h in [("A3",420,297),("A0",1189,841)]:
            p=Path(d)/f"{name}.pdf";fixture(p,w,h)
            for zoom in (100,300):
                result["samples"][f"{name}_{zoom}"]=measure(p,zoom)
    result["maxRssMiB_self"]=round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss/1024,1)
    result["maxRssMiB_child"]=round(resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss/1024,1)
    print("BENCHMARK_JSON="+json.dumps(result,ensure_ascii=False))
if __name__=="__main__":main()
