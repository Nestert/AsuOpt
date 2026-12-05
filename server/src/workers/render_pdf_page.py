"""Read-only PDF preview: output bounded PNG and separate metadata."""
import sys
import math
from pathlib import Path
import fitz

def render(file, page_number, output, zoom=100):
    with fitz.open(file) as doc:
        if not doc.is_pdf or doc.needs_pass or not 1 <= page_number <= len(doc):
            raise ValueError("PDF or page unavailable")
        page = doc[page_number - 1]
        rect = page.rect
        if rect.width <= 0 or rect.height <= 0:
            raise ValueError("Invalid page dimensions")
        if zoom not in (100, 150, 200, 250, 300):
            raise ValueError("Unsupported preview zoom")
        # Bound dimensions and total pixel count, including rounding.
        max_side = min(6600, 2200 * zoom / 100)
        max_pixels = 24_000_000
        scale = min(6, max_side / max(rect.width, rect.height),
                    math.sqrt(max_pixels / (rect.width * rect.height)))
        page.get_pixmap(matrix=fitz.Matrix(scale, scale), alpha=False).save(output)
        return len(doc)

if __name__ == "__main__":
    if len(sys.argv) not in (4, 5):
        raise SystemExit(2)
    print(render(Path(sys.argv[1]), int(sys.argv[2]), Path(sys.argv[3]), int(sys.argv[4]) if len(sys.argv) == 5 else 100))
