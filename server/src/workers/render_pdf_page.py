"""Read-only PDF preview: output bounded PNG and separate metadata."""
import sys
from pathlib import Path
import fitz

def render(file, page_number, output):
    with fitz.open(file) as doc:
        if not doc.is_pdf or doc.needs_pass or not 1 <= page_number <= len(doc):
            raise ValueError("PDF or page unavailable")
        page = doc[page_number - 1]
        rect = page.rect
        if rect.width <= 0 or rect.height <= 0:
            raise ValueError("Invalid page dimensions")
        scale = min(3, 2200 / max(rect.width, rect.height))
        page.get_pixmap(matrix=fitz.Matrix(scale, scale), alpha=False).save(output)
        return len(doc)

if __name__ == "__main__":
    if len(sys.argv) != 4:
        raise SystemExit(2)
    print(render(Path(sys.argv[1]), int(sys.argv[2]), Path(sys.argv[3])))
