import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import fitz


ROOT = Path(__file__).resolve().parents[1]
WORKER = ROOT / 'server/src/workers/extract_pdf_text.py'


class PdfWorkerTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.directory = Path(self.temporary.name)

    def tearDown(self):
        self.temporary.cleanup()

    def run_worker(self, pdf, no_site=False):
        output = self.directory / 'extract.json'
        command = [sys.executable] + (['-S'] if no_site else []) + [str(WORKER), str(pdf), str(output)]
        subprocess.run(command, check=True, capture_output=True, timeout=15)
        return json.loads(output.read_text())

    def text_pdf(self, text):
        file = self.directory / 'text.pdf'
        with fitz.open() as document:
            page = document.new_page()
            page.insert_text((72, 72), text)
            document.save(file)
        return file

    def test_short_numbers_and_dates_are_extracted_without_false_scan_classification(self):
        result = self.run_worker(self.text_pdf('24\n30.09.2026\n12:00\nRev. 01'))
        self.assertTrue(result['available'])
        self.assertIn('30.09.2026', result['pages'][0]['text'])
        self.assertIn('24', result['pages'][0]['text'])
        self.assertFalse(result['pages'][0]['isScanned'])
        self.assertEqual(result['warnings'], [])

    def test_images_are_reported_even_when_a_page_contains_a_text_header(self):
        original = self.text_pdf('24 30.09.2026')
        with fitz.open(original) as document:
            image = document[0].get_pixmap().tobytes('png')
        scan = self.directory / 'scan.pdf'
        with fitz.open() as document:
            page = document.new_page()
            page.insert_image(page.rect, stream=image)
            page.insert_text((72, 45), 'Header 24')
            document.save(scan)
        result = self.run_worker(scan)
        self.assertTrue(result['pages'][0]['hasImages'])
        self.assertIn('Header 24', result['pages'][0]['text'])
        self.assertTrue(result['warnings'])

    def test_missing_dependency_and_broken_pdf_have_explicit_unavailable_results(self):
        file = self.text_pdf('24')
        result = self.run_worker(file, no_site=True)
        self.assertFalse(result['available'])
        self.assertIn('PyMuPDF', result['error'])
        broken = self.directory / 'broken.pdf'
        broken.write_bytes(b'broken PDF')
        result = self.run_worker(broken)
        self.assertFalse(result['available'])
        self.assertTrue(result['error'])
        self.assertEqual(result['pages'], [])

    def test_runtime_probe_checks_the_native_pdf_engine_and_fails_without_dependency(self):
        command = [sys.executable, str(WORKER), '--check']
        available = subprocess.run(command, check=True, capture_output=True, timeout=15)
        result = json.loads(available.stdout)
        self.assertTrue(result['available'])
        self.assertEqual(result['worker'], 1)
        self.assertEqual(result['pymupdf'], fitz.VersionBind)
        missing = subprocess.run([sys.executable, '-S', str(WORKER), '--check'], capture_output=True, timeout=15)
        self.assertEqual(missing.returncode, 1)
        self.assertFalse(json.loads(missing.stdout)['available'])

    def test_build_contains_the_same_python_worker(self):
        packaged = ROOT / 'server/dist/workers/extract_pdf_text.py'
        self.assertEqual(packaged.read_bytes(), WORKER.read_bytes())


if __name__ == '__main__':
    unittest.main()
