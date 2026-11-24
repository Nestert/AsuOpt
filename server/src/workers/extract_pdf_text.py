#!/usr/bin/env python3
"""Extract page text and explicit coverage; no OCR or removal of engineering values."""
import json
import sys


def extract(pdf_path, out_path):
    result = {'available': False, 'pageCount': 0, 'pages': [], 'warnings': [], 'error': None}
    try:
        import fitz
        with fitz.open(pdf_path) as document:
            if document.needs_pass:
                raise ValueError('PDF защищён паролем')
            result['available'] = True
            result['pageCount'] = len(document)
            for index in range(len(document)):
                record = {'page': index + 1, 'text': '', 'isScanned': False, 'hasImages': False, 'error': None}
                try:
                    page = document[index]
                    record['text'] = page.get_text('text')
                    # Short text is valid engineering data. Empty pages containing
                    # images/drawings cannot be certified by text extraction.
                    record['hasImages'] = bool(page.get_images(full=True))
                    record['isScanned'] = not record['text'].strip() and bool(record['hasImages'] or page.get_drawings())
                    if record['hasImages'] and record['text'].strip():
                        result['warnings'].append(f'Страница {index + 1}: содержит изображения; извлечённый текст может быть неполным. OCR не выполнялся.')
                    if record['isScanned']:
                        result['warnings'].append(f'Страница {index + 1}: нет извлечённого текста, возможно скан. OCR не выполнялся.')
                except Exception as error:
                    record['error'] = str(error)
                    result['warnings'].append(f'Страница {index + 1}: ошибка извлечения текста: {error}')
                result['pages'].append(record)
    except ImportError:
        result['error'] = 'PyMuPDF (fitz) не установлен'
    except Exception as error:
        result['error'] = f'Не удалось открыть PDF: {error}'
    with open(out_path, 'w', encoding='utf-8') as output:
        json.dump(result, output, ensure_ascii=False)


def check_runtime():
    result = {'available': False, 'python': list(sys.version_info[:3]), 'pymupdf': None, 'worker': 1}
    try:
        if sys.version_info < (3, 11):
            raise RuntimeError('Python 3.11+ required')
        import fitz
        from pdf_inspection import compare_page
        # Exercise the native PDF engine, not just its import.
        with fitz.open() as document:
            page = document.new_page()
            page.insert_text((72, 72), '24 30.09.2026')
            with fitz.open(stream=document.tobytes(), filetype='pdf') as reopened:
                if '30.09.2026' not in reopened[0].get_text('text'):
                    raise RuntimeError('PDF engine self-test failed')
                if compare_page(document, reopened, 1)['status'] != 'unchanged':
                    raise RuntimeError('PDF graphics self-test failed')
        result.update(available=True, pymupdf=fitz.VersionBind)
    except Exception:
        pass
    print(json.dumps(result))
    return 0 if result['available'] else 1


if __name__ == '__main__':
    if sys.argv[1:] == ['--check']:
        sys.exit(check_runtime())
    if len(sys.argv) != 3:
        sys.exit('Usage: extract_pdf_text.py <pdf_path> <out_json_path>')
    extract(sys.argv[1], sys.argv[2])
