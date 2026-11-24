import base64
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import fitz


ROOT = Path(__file__).resolve().parents[1]
WORKER = ROOT / 'server/src/workers/pdf_inspection.py'
CYRILLIC_FONT = fitz.Font("cjk").buffer


class PdfInspectionTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.folder = Path(self.temporary.name)
        self.base = self.folder / 'base.pdf'
        self.target = self.folder / 'target.pdf'

    def worker(self, mode, files, **params):
        output = self.folder / 'result.json'
        subprocess.run([sys.executable, str(WORKER), mode, str(output), *map(str, files)],
                       input=json.dumps(params), text=True, check=True, capture_output=True, timeout=20)
        return json.loads(output.read_text())

    def engineering_pair(self):
        for target, file in [(False, self.base), (True, self.target)]:
            with fitz.open() as pdf:
                page = pdf.new_page(width=400, height=230)
                page.draw_line((30, 100), (366, 100), color=(0, 0, 0), width=2)
                page.draw_rect(fitz.Rect(40 if not target else 260, 145, 90 if not target else 310, 188),
                               color=(0, 0, 0), fill=(0, 0, 0))
                page.draw_rect(fitz.Rect(154, 130, 197, 170), fill=(0, 0, 1) if target else (1, 0, 0), color=None)
                page = pdf.new_page(width=400, height=230)
                page.insert_text((38, 100), '24  30.09.2026  Rev. 01')
                pdf.new_page(width=420 if target else 400, height=230)
                if target:
                    pdf.new_page(width=400, height=230)
                pdf.save(file)

    def test_vector_edits_colour_only_changes_unchanged_page_geometry_and_page_count(self):
        self.engineering_pair()
        summary = self.worker('graphics', [self.base, self.target], first=1, limit=4)
        self.assertEqual(summary['status'], 'available')
        self.assertEqual(summary['pageCount'], 4)
        self.assertEqual([p['status'] for p in summary['pages']], ['changed', 'unchanged', 'geometry', 'added'])
        self.assertEqual(self.worker('graphics', [self.target, self.base], first=4, limit=1)['pages'][0]['status'], 'removed')
        changed = summary['pages'][0]
        self.assertGreater(changed['changedPixels'], 18000)
        self.assertEqual(len(changed['regions']), 3)
        for x, y in [(0.17, 0.71), (0.44, 0.65), (0.69, 0.72)]:
            self.assertTrue(any(r['x'] <= x <= r['x'] + r['width'] and r['y'] <= y <= r['y'] + r['height']
                                for r in changed['regions']), (x, y, changed['regions']))
        render = self.worker('image', [self.base, self.target], page=1, layer='overlay')
        png = fitz.Pixmap(base64.b64decode(render['png']))
        self.assertEqual(png.pixel(130, 325), (204, 46, 66))
        self.assertEqual(png.pixel(350, 300), (112, 67, 172))
        self.assertEqual(png.pixel(565, 325), (0, 120, 88))
        self.assertEqual(self.worker('image', [self.base, self.target], page=3, layer='overlay')['status'], 'layer_unavailable')
        self.assertEqual(self.worker('image', [self.base, self.target], page=4, layer='base')['status'], 'layer_unavailable')
        self.assertEqual(self.worker('image', [self.base, self.target], page=5, layer='target')['status'], 'page_missing')
        preview = self.worker('preview', [self.target], page=1)
        self.assertEqual(fitz.Pixmap(base64.b64decode(preview['png'])).pixel(565, 325), (0, 0, 0))
        self.assertEqual(self.worker('preview', [self.base], page=4)['status'], 'page_missing')


    def test_search_is_casefolded_keeps_leading_zeros_and_marks_scan_and_vector_coverage(self):
        raster = self.folder / 'scan.png'
        with fitz.open() as scan:
            page = scan.new_page(width=200, height=100)
            page.insert_text((30, 45), '24')
            page.get_pixmap().save(raster)
        with fitz.open() as pdf:
            page = pdf.new_page(width=390, height=250)
            page.insert_font(fontname='fixture', fontbuffer=CYRILLIC_FONT)
            page.insert_text((45, 50), 'Насос 00123\nПодача 24 м³/ч', fontname='fixture')
            page = pdf.new_page(width=390, height=250)
            page.insert_image(fitz.Rect(10, 10, 200, 150), filename=str(raster))
            page.insert_font(fontname='fixture', fontbuffer=CYRILLIC_FONT)
            page.insert_text((30, 170), 'насос 123', fontname='fixture')
            pdf.new_page(width=390, height=250)
            page = pdf.new_page(width=390, height=250)
            page.draw_rect(fitz.Rect(20, 25, 300, 200))
            pdf.save(self.base)
        result = self.worker('search', [self.base], q='НАСОС 00123', first=1, limit=3)
        self.assertEqual(result['status'], 'partial')
        self.assertEqual(result['nextPage'], 4)
        self.assertEqual(result['unreadablePages'], [2])
        self.assertEqual([(match['page'], match['occurrences']) for match in result['hits']], [(1, 1)])
        self.assertIn('Насос 00123', result['hits'][0]['snippet'])
        next_result = self.worker('search', [self.base], q='насос', first=4, limit=3)
        self.assertEqual(next_result['unreadablePages'], [4])
        self.assertIsNone(next_result['nextPage'])
        self.assertEqual(next_result['hits'], [])

    def test_assistant_retains_labelled_values_and_their_pages_even_with_a_partial_scan(self):
        with fitz.open() as pdf:
            page = pdf.new_page()
            page.insert_font(fontname='fixture', fontbuffer=CYRILLIC_FONT)
            page.insert_text((40, 50), 'Производитель: Завод № 02\nАртикул: 00017 АБ-01', fontname='fixture')
            page.insert_text((40, 120), 'Серийный номер: 00318\nКод заказа:\n99012', fontname='fixture')
            page = pdf.new_page()
            page.insert_text((40, 50), 'Order code: 00019-B\nExtended order code: 9044C')
            pdf.new_page().draw_rect(fitz.Rect(20, 25, 300, 200))
            pdf.save(self.base)
        result = self.worker('assistant', [self.base], first=1, limit=3)
        self.assertEqual(result['status'], 'partial')
        self.assertEqual(result['unreadablePages'], [3])
        self.assertEqual(result['candidates'], [
            {'field': 'manufacturer', 'value': 'Завод № 02', 'page': 1, 'evidence': 'Производитель: Завод № 02'},
            {'field': 'article', 'value': '00017 АБ-01', 'page': 1, 'evidence': 'Артикул: 00017 АБ-01'},
            {'field': 'article', 'value': '00019-B', 'page': 2, 'evidence': 'Order code: 00019-B'},
        ])
        self.assertEqual(self.worker('assistant', [self.base], first=2, limit=1)['nextPage'], 3)
        self.assertEqual(self.worker('assistant', [self.base], first=4, limit=1), {'status': 'page_missing'})

    def test_assistant_marks_truncated_instead_of_hiding_extra_candidates(self):
        with fitz.open() as pdf:
            page = pdf.new_page()
            for index in range(52):
                page.insert_text((40, 30 + index * 12), f'Part number: {index:05}')
            pdf.save(self.base)
        result = self.worker('assistant', [self.base], first=1, limit=1)
        self.assertEqual(result['status'], 'partial')
        self.assertTrue(result['truncated'])
        self.assertEqual(len(result['candidates']), 50)

    def test_raster_only_graphic_edit_and_unavailable_pdf(self):
        self.engineering_pair()
        for source in [self.base, self.target]:
            with fitz.open(source) as pdf:
                picture = pdf[0].get_pixmap()
            with fitz.open() as scanned:
                page = scanned.new_page(width=400, height=230)
                page.insert_image(page.rect, pixmap=picture)
                scanned.save(source)
        summary = self.worker('graphics', [self.base, self.target], first=1, limit=2)
        self.assertEqual(summary['pages'][0]['status'], 'changed')
        self.assertEqual(self.worker('search', [self.base], first=1, limit=2, q='24')['status'], 'partial')
        self.target.write_text('broken')
        self.assertEqual(self.worker('graphics', [self.base, self.target], first=1, limit=2)['status'], 'unavailable')
        self.assertEqual(self.worker('search', [self.target], first=1, limit=2, q='24')['reason'], 'invalid_pdf')

    def test_packaged_worker_is_identical(self):
        self.assertEqual((ROOT / 'server/dist/workers/pdf_inspection.py').read_bytes(), WORKER.read_bytes())

    def test_password_protected_pdf_does_not_return_an_empty_success(self):
        with fitz.open() as pdf:
            pdf.new_page().insert_text((25, 35), '24')
            pdf.save(self.base, encryption=fitz.PDF_ENCRYPT_AES_256, owner_pw='owner', user_pw='reader')
        result = self.worker('search', [self.base], first=1, limit=2, q='24')
        self.assertEqual(result, {'status': 'unavailable', 'reason': 'protected_pdf'})
