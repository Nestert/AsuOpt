#!/usr/bin/env python3
"""Inspect visible PDF revisions and extracted text without modifying source files."""
import base64
from contextlib import ExitStack
import json
import math
import re
import sys
import unicodedata

import fitz


MAX_SIDE = 1600
MAX_SCALE = 2
CHANNEL_THRESHOLD = 24
REGION_TILE = 24
REGION_LIMIT = 40
ASSISTANT_LIMIT = 50
ASSISTANT_LABELS = {
    'производитель': 'manufacturer', 'изготовитель': 'manufacturer', 'manufacturer': 'manufacturer',
    'артикул': 'article', 'код заказа': 'article', 'order code': 'article', 'order number': 'article',
    'part number': 'article', 'article number': 'article',
}
ARTICLE_CODE = re.compile(r'[\w()+./\-–]+(?: [\w()+./\-–]+){0,3}')
UNKNOWN_VALUE = re.compile(r'[—–\-_.]+|n/?a|не указан[оа]?|не задан[оа]?|нет', re.IGNORECASE)
REMOVED = bytes((204, 46, 66))
ADDED = bytes((0, 120, 88))
MODIFIED = bytes((112, 67, 172))


class UnavailablePdf(Exception):
    pass


def open_pdf(stack, filename):
    try:
        document = stack.enter_context(fitz.open(filename))
    except (RuntimeError, ValueError) as error:
        raise UnavailablePdf('invalid_pdf') from error
    if not document.is_pdf:
        raise UnavailablePdf('invalid_pdf')
    if document.needs_pass:
        raise UnavailablePdf('protected_pdf')
    if not len(document):
        raise UnavailablePdf('empty_pdf')
    return document


def normalized_text(text):
    return ' '.join(unicodedata.normalize('NFC', text).split())


def search(document, first, limit, q):
    needle = normalized_text(q).casefold()
    last = min(len(document), first + limit - 1)
    hits, unreadable = [], []
    for number in range(first, last + 1):
        try:
            page = document[number - 1]
            extracted = normalized_text(page.get_text('text'))
            if page.get_image_info() or (not extracted and page.get_drawings()):
                unreadable.append(number)
        except (RuntimeError, ValueError):
            unreadable.append(number)
            continue
        folded = extracted.casefold()
        position = folded.find(needle) if needle else -1
        if position < 0:
            continue
        # Unicode case folding can expand characters. Map the match offset
        # back to the original text so the snippet preserves its spelling.
        offset, end = 0, 0
        for index, character in enumerate(extracted):
            offset += len(character.casefold())
            if offset > position:
                end = index
                break
        hits.append({'page': number, 'occurrences': folded.count(needle),
                     'snippet': extracted[max(0, end - 60):end + len(needle) + 100]})
    return {'status': 'partial' if unreadable else 'available', 'pageCount': len(document),
            'firstPage': first, 'nextPage': last + 1 if last < len(document) else None,
            'hits': hits, 'unreadablePages': unreadable}


def assistant(document, first, limit):
    if first > len(document):
        return {'status': 'page_missing'}
    last = min(len(document), first + limit - 1)
    candidates, unreadable, seen = [], [], set()
    truncated = False
    for number in range(first, last + 1):
        try:
            page = document[number - 1]
            text = page.get_text('text')
            if page.get_image_info() or (not text.strip() and page.get_drawings()):
                unreadable.append(number)
        except (RuntimeError, ValueError):
            unreadable.append(number)
            continue
        for raw in text.splitlines():
            line = normalized_text(raw)
            label, separator, value = line.partition(':')
            field = ASSISTANT_LABELS.get(label.rstrip().casefold())
            value = value.strip()
            if not separator or not field or not 1 <= len(value) <= 255 or len(line) > 300:
                continue
            if UNKNOWN_VALUE.fullmatch(value) or re.search(r'[:\ufffd]', value):
                continue
            if field == 'article' and not ARTICLE_CODE.fullmatch(value):
                continue
            evidence_key = field, value, number
            if evidence_key in seen:
                continue
            if len(candidates) == ASSISTANT_LIMIT:
                truncated = True
                break
            seen.add(evidence_key)
            candidates.append({'field': field, 'value': value, 'page': number, 'evidence': line})
    return {'status': 'partial' if unreadable or truncated else 'available',
            'pageCount': len(document), 'firstPage': first,
            'nextPage': last + 1 if last < len(document) else None,
            'candidates': candidates, 'unreadablePages': unreadable, 'truncated': truncated}


def point_size(page):
    if page is None:
        return None
    return {'width': round(page.rect.width, 3), 'height': round(page.rect.height, 3)}


def render(page):
    longest = max(page.rect.width, page.rect.height)
    if not math.isfinite(longest) or longest <= 0:
        raise ValueError('Invalid page size')
    scale = min(MAX_SCALE, MAX_SIDE / longest)
    bitmap = page.get_pixmap(matrix=fitz.Matrix(scale, scale), colorspace=fitz.csRGB, alpha=False)
    if bitmap.width < 1 or bitmap.height < 1 or max(bitmap.width, bitmap.height) > MAX_SIDE + 1:
        raise ValueError('Invalid raster size')
    return bitmap


def colours_match(left, right, offset):
    return (abs(left[offset] - right[offset]) <= CHANNEL_THRESHOLD
            and abs(left[offset + 1] - right[offset + 1]) <= CHANNEL_THRESHOLD
            and abs(left[offset + 2] - right[offset + 2]) <= CHANNEL_THRESHOLD)


def changed_colour(left, right, offset):
    white = 255 - CHANNEL_THRESHOLD
    before_white = min(left[offset:offset + 3]) >= white
    after_white = min(right[offset:offset + 3]) >= white
    if before_white != after_white:
        return ADDED if before_white else REMOVED
    return MODIFIED


def region_union(first, second):
    return (min(first[0], second[0]), min(first[1], second[1]),
            max(first[2], second[2]), max(first[3], second[3]))


def regions_from_tiles(tiles, width, height):
    regions = []
    while tiles:
        tile, bounds = tiles.popitem()
        remaining = [tile]
        while remaining:
            column, row = remaining.pop()
            for x in range(column - 1, column + 2):
                for y in range(row - 1, row + 2):
                    neighbour = tiles.pop((x, y), None)
                    if neighbour:
                        bounds = region_union(bounds, neighbour)
                        remaining.append((x, y))
        left, top, right, bottom = bounds
        regions.append({'x': left / width, 'y': top / height,
                        'width': (right - left) / width, 'height': (bottom - top) / height})
    return sorted(regions, key=lambda item: (item['y'], item['x']))


def difference(left, right, overlay=False):
    width, height = right.width, right.height
    before, after = left.samples, right.samples
    pixels = bytearray(after) if overlay else None
    tiles = {}
    changed = 0
    if before != after:
        for y in range(height):
            start = y * width * 3
            end = start + width * 3
            if before[start:end] == after[start:end]:
                continue
            for x in range(width):
                offset = start + x * 3
                if colours_match(before, after, offset):
                    continue
                changed += 1
                if pixels is not None:
                    pixels[offset:offset + 3] = changed_colour(before, after, offset)
                else:
                    tile = (x // REGION_TILE, y // REGION_TILE)
                    box = (x, y, x + 1, y + 1)
                    tiles[tile] = region_union(tiles[tile], box) if tile in tiles else box
    regions = regions_from_tiles(tiles, width, height)
    image = fitz.Pixmap(fitz.csRGB, width, height, bytes(pixels), False) if pixels is not None else None
    return changed, regions, image


def page_pair(base, target, number):
    return (base[number - 1] if number <= len(base) else None,
            target[number - 1] if number <= len(target) else None)


def compare_page(base, target, number):
    report = {'page': number, 'baseSize': None, 'targetSize': None, 'regions': [], 'regionCount': 0}
    try:
        before, after = page_pair(base, target, number)
        report.update(baseSize=point_size(before), targetSize=point_size(after))
        if before is None or after is None:
            return dict(report, status='added' if before is None else 'removed')
        if report['baseSize'] != report['targetSize']:
            return dict(report, status='geometry')
        left, right = render(before), render(after)
        if (left.width, left.height) != (right.width, right.height):
            return dict(report, status='geometry')
        changed, regions, _ = difference(left, right)
        return dict(report, status='changed' if changed else 'unchanged', changedPixels=changed,
                    comparedPixels=right.width * right.height, regions=regions[:REGION_LIMIT], regionCount=len(regions))
    except (RuntimeError, ValueError):
        return dict(report, status='unavailable')


def graphics(base, target, first, limit):
    count = max(len(base), len(target))
    last = min(count, first + limit - 1)
    return {'status': 'available', 'pageCount': count, 'firstPage': first,
            'nextPage': last + 1 if last < count else None,
            'pages': [compare_page(base, target, number) for number in range(first, last + 1)]}


def encoded_png(bitmap):
    return {'status': 'available', 'png': base64.b64encode(bitmap.tobytes('png')).decode('ascii')}


def preview(document, page):
    if page > len(document):
        return {'status': 'page_missing'}
    try:
        return encoded_png(render(document[page - 1]))
    except (RuntimeError, ValueError):
        return {'status': 'render_failed'}


def image(base, target, page, layer):
    if page > max(len(base), len(target)):
        return {'status': 'page_missing'}
    try:
        before, after = page_pair(base, target, page)
        if layer == 'overlay':
            if before is None or after is None or point_size(before) != point_size(after):
                return {'status': 'layer_unavailable'}
            left, right = render(before), render(after)
            if (left.width, left.height) != (right.width, right.height):
                return {'status': 'layer_unavailable'}
            _, _, bitmap = difference(left, right, overlay=True)
        else:
            selected = before if layer == 'base' else after
            if selected is None:
                return {'status': 'layer_unavailable'}
            bitmap = render(selected)
        return encoded_png(bitmap)
    except (RuntimeError, ValueError):
        return {'status': 'render_failed'}


def main():
    mode, output, *paths = sys.argv[1:]
    options = json.load(sys.stdin)
    try:
        with ExitStack() as stack:
            documents = [open_pdf(stack, filename) for filename in paths]
            result = {'search': search, 'assistant': assistant, 'graphics': graphics,
                      'image': image, 'preview': preview}[mode](*documents, **options)
    except UnavailablePdf as error:
        result = {'status': 'unavailable', 'reason': str(error)}
    with open(output, 'w', encoding='utf-8') as target:
        json.dump(result, target, ensure_ascii=False)


if __name__ == '__main__':
    main()
