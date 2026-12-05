"""Optional lossless PNG encoding comparisons of the same raster. Requires Pillow."""
import hashlib,io,json,math,tempfile,time
from pathlib import Path
import fitz
from PIL import Image
from pdf_preview import fixture,sample_stats

def main():
    result={}
    with tempfile.TemporaryDirectory(prefix="asu-png-bench-") as folder:
        for name,w,h in [("A3",420,297),("A0",1189,841)]:
            path=Path(folder)/f"{name}.pdf";fixture(path,w,h)
            with fitz.open(path) as doc:
                page=doc[0];r=page.rect
                scale=min(6,6600/max(r.width,r.height),math.sqrt(24_000_000/(r.width*r.height)))
                pix=page.get_pixmap(matrix=fitz.Matrix(scale,scale),alpha=False)
                image=Image.frombytes("RGB",(pix.width,pix.height),pix.samples)
                original=hashlib.sha256(image.tobytes()).digest()
                sample={}
                for level in ("mupdf",0,1,3,6):
                    times=[];sizes=[]
                    for _ in range(5):
                        t=time.perf_counter()
                        if level=="mupdf": encoded=pix.tobytes("png")
                        else:
                            output=io.BytesIO();image.save(output,format="PNG",compress_level=level);encoded=output.getvalue()
                        times.append((time.perf_counter()-t)*1000);sizes.append(len(encoded))
                        with Image.open(io.BytesIO(encoded)) as decoded:
                            assert decoded.size==image.size and hashlib.sha256(decoded.convert("RGB").tobytes()).digest()==original
                    sample[str(level)]={"encodeMs":sample_stats(times),"bytes":sizes[0],"pixelsIdentical":True}
                result[name]=sample
    print("BENCHMARK_JSON="+json.dumps(result))
if __name__=="__main__":main()
