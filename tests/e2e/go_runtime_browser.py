"""First launch without a Node server or seeded database."""
import csv
import os
from pathlib import Path
import re
import secrets
import sqlite3
import subprocess
import sys
import tempfile
import zipfile
from contextlib import closing
import fitz
from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from pilot import GO, serve


def check_pdf_viewer(page, url):
    with fitz.open() as pdf:
        for width, height in [(595, 842), (3370, 2384)]:
            sheet = pdf.new_page(width=width, height=height)
            sheet.draw_rect(sheet.rect + (5, 5, -5, -5))
        response = page.request.post(url + '/api/documents', headers={
            'Authorization': 'Bearer ' + page.evaluate("localStorage.getItem('token')"),
            'X-AsuOpt-Project': '1',
        }, multipart={'projectId': '1', 'name': 'PDF layout',
                      'file': dict(name='sheets.pdf', mimeType='application/pdf', buffer=pdf.tobytes())})
    assert response.ok, response.status
    doc = response.json()
    page.goto(f"{url}/?project=1&section=documents&doc={doc['id']}&version={doc['latestVersion']['id']}&sheet=1")
    modal = page.get_by_role('dialog', name='PDF: PDF layout · v1')

    def measure(number):
        img = modal.get_by_alt_text(f'Страница {number}')
        expect(img).to_be_visible()
        img.evaluate('img => img.decode()')
        box = img.bounding_box()
        assert box == modal.get_by_label('Графические замечания').bounding_box()
        assert abs(box['width'] / box['height'] - img.evaluate('i => i.naturalWidth/i.naturalHeight')) < .01
        return box

    def check_fit(number):
        box = measure(number)
        area = modal.locator('.pdf-sheet').bounding_box()
        assert min(area['width'] - box['width'], area['height'] - box['height']) < 4, (box, area)
        for axis, size in [('x', 'width'), ('y', 'height')]:
            assert 0 <= area[axis] <= box[axis]
            assert box[axis] + box[size] <= min(page.viewport_size[size], area[axis] + area[size]) + 1, (box, area)
        return box

    original = page.viewport_size
    first = check_fit(1)
    modal.get_by_role('button', name='−', exact=True).click()
    assert abs(measure(1)['height'] * 2 - first['height']) < 1
    modal.get_by_role('button', name='Лист целиком').click()
    modal.get_by_role('button', name='+', exact=True).click()
    expect(modal.get_by_text('150%', exact=True)).to_be_visible()
    assert measure(1)['height'] > first['height'] * 1.4
    modal.get_by_role('button', name='Лист целиком').click()
    expect(modal.get_by_text('100%', exact=True)).to_be_visible()
    for number in (1, 2):
        if number == 2:
            modal.get_by_role('button', name='→', exact=True).click()
        for width, height in [(1920, 1080), (390, 844), (844, 390), (1366, 768)]:
            page.set_viewport_size(dict(width=width, height=height))
            check_fit(number)
    page.set_viewport_size(original)
    print('PDF sheets fit the viewport after opening, resizing, zoom reset and page change.')


def check_document_review(page, url):
    # Use the two-page document from check_pdf_viewer on this disposable instance.
    password = secrets.token_urlsafe(18)
    for name in ('designer', 'checker'):
        result = page.request.post(url + '/api/auth/register', data={
            'username': name, 'email': name + '@example.test', 'password': password})
        assert result.ok, result.status
    board = url + '/?project=1&section=board'
    page.goto(board)
    row = page.get_by_role('row').filter(has_text='PDF layout')
    card = page.get_by_role('dialog', name='Ревизия: PDF layout · v1')
    assign = row.get_by_role('button', name='Назначить исполнителя')
    expect(assign).to_be_visible()
    assign.click()

    def choose(label, user):
        field = card.get_by_role('combobox', name=label)
        field.click()
        list_id = field.get_attribute('aria-controls')
        options = page.locator(f'.ant-select-dropdown:has([id="{list_id}"]) .ant-select-item-option')
        if label == 'Проверяющие':
            executor = options.filter(has_text='designer')
            executor.click()
            expect(executor).to_have_attribute('aria-selected', 'false')
        options.get_by_text(user, exact=True).click()
        page.keyboard.press('Escape')

    choose('Исполнители', 'designer')
    card.get_by_role('button', name='Сохранить', exact=True).click()
    expect(row.get_by_text('designer', exact=True)).to_be_visible()
    card.get_by_role('button', name='Close').click()
    page.reload()
    row.get_by_role('button', name='Разработка / доработка').click()
    expect(card.get_by_text('designer', exact=True)).to_be_visible()
    card.get_by_role('button', name='Передать на проверку').click()
    expect(card.get_by_text('Выберите проверяющего')).to_be_visible()
    choose('Проверяющие', 'checker')
    expect(card.get_by_text('Выберите проверяющего', exact=True)).to_be_hidden()
    card.get_by_role('button', name='Передать на проверку').click()
    expect(row.get_by_text('checker', exact=True)).to_be_visible()
    expect(card.get_by_role('combobox', name='Исполнители')).to_be_enabled()
    choose('Исполнители', 'engineer')
    with page.expect_response(lambda r: r.request.method == 'PUT' and r.url.endswith('/review')) as saved:
        card.get_by_role('button', name='Сохранить', exact=True).click()
    assert saved.value.ok and saved.value.json()['status'] == 'in_review'
    card.get_by_role('button', name='Close').click()

    reviewer = page.context.browser.new_page(locale='ru-RU')
    try:
        reviewer.goto(url + '/?project=1&section=tasks')
        reviewer.locator('input[autocomplete=username]').fill('checker')
        reviewer.locator('input[type=password]').fill(password)
        reviewer.locator('button[type=submit]').click()
        reviewer.get_by_role('button', name='PDF layout', exact=True).click()
        decision = reviewer.get_by_role('dialog', name='Ревизия: PDF layout · v1')
        expect(decision.get_by_role('combobox', name='Исполнители')).to_be_disabled()
        decision.get_by_role('button', name='Открыть PDF').click()
        pdf = reviewer.get_by_role('dialog', name='PDF: PDF layout · v1')
        overlay = pdf.get_by_label('Графические замечания')
        expect(overlay).to_be_visible()
        overlay.hover(trial=True)
        box = overlay.bounding_box()
        reviewer.mouse.move(box['x'] + 30, box['y'] + 50)
        reviewer.mouse.down()
        reviewer.mouse.move(box['x'] + 130, box['y'] + 100, steps=4)
        reviewer.mouse.up()
        pdf.get_by_placeholder('Опишите замечание').fill('Проверить штамп')
        pdf.get_by_role('button', name='Сохранить', exact=True).click()
        expect(pdf.get_by_placeholder('Опишите замечание')).to_have_count(0)
        expect(pdf.get_by_text('Проверить штамп', exact=True)).to_be_visible()
        note = pdf.get_by_role('button', name=re.compile('Проверить штамп'))
        mark = overlay.get_by_label('Прямоугольное замечание')
        expect(mark).to_have_css('stroke', 'rgb(191, 18, 48)')
        note.click()
        expect(note).to_have_attribute('aria-pressed', 'true')
        expect(note).to_have_css('border-top-color', 'rgb(0, 91, 216)')
        expect(mark).to_have_css('stroke', 'rgb(0, 91, 216)')
        expect(mark).to_have_css('stroke-width', '5px')
        halo = overlay.locator('rect[aria-hidden="true"]')
        expect(halo).to_have_css('stroke', 'rgb(255, 255, 255)')
        expect(halo).to_have_css('stroke-width', '9px')
        pdf.get_by_role('button', name='+', exact=True).click()
        expect(pdf.get_by_text('150%', exact=True)).to_be_visible()
        expect(note).to_have_attribute('aria-pressed', 'true')
        expect(mark).to_have_css('vector-effect', 'non-scaling-stroke')
        note.press('Enter')
        expect(note).to_have_attribute('aria-pressed', 'false')
        expect(mark).to_have_css('stroke', 'rgb(191, 18, 48)')
        expect(halo).to_have_count(0)
        pdf.get_by_role('button', name='Close').click()
        expect(pdf).to_be_hidden()
        decision.get_by_role('button', name='Согласовать', exact=True).click()
        expect(decision.get_by_text('Внутреннее согласование завершено', exact=False)).to_be_visible()
    finally:
        reviewer.close()
    page.goto(board)
    row.get_by_role('button', name='Назначить по замечанию').click()
    register = page.get_by_role('dialog', name='Замечания: PDF layout')
    register.get_by_role('button', name='Назначить ответственного').click()
    edit = page.get_by_role('dialog', name='Назначение ответственного')
    edit.get_by_role('combobox').select_option(label='designer')
    edit.get_by_role('button', name='Сохранить').click()
    expect(register.get_by_text('Ответственный: designer')).to_be_visible()
    register.get_by_role('button', name='Close').click()
    expect(row.get_by_role('button', name='Устранить замечание')).to_be_visible()
    page.goto(url + '/?project=1&section=documents')
    row.get_by_role('button', name='Карточка ревизии').click()
    expect(card.get_by_text('Внутреннее согласование завершено', exact=False)).to_be_visible()
    expect(card.get_by_role('combobox', name='Исполнители')).to_be_enabled()
    expect(card.locator('.ant-select-selection-item').filter(has_text='engineer')).to_be_visible()
    choose('Исполнители', 'engineer')  # Toggle the additional executor off before swapping.
    card.get_by_role('button', name='Поменять роли местами').click()
    with page.expect_response(lambda r: r.request.method == 'PUT' and r.url.endswith('/review')) as changed:
        card.get_by_role('button', name='Сохранить', exact=True).click()
    assert changed.value.ok and changed.value.json()['status'] == 'in_review'
    page.reload()
    expect(card.get_by_text('На проверке', exact=True)).to_be_visible()
    expect(card.get_by_text('Прежний проверяющий', exact=True)).to_be_visible()
    expect(card.get_by_text('Ожидает решения', exact=True)).to_be_visible()
    print('Board, draft, submission, reviewer task, PDF remark, approval, assignee and admin role swap passed.')


def check_csv_templates(page):
    for kind, required, total in [('kip', 2, 24), ('zra', 1, 31), ('signals', 3, 5)]:
        page.get_by_role('combobox', name='Данные').select_option(kind)
        for name, variant, count in [('Только обязательные', 'minimal', required), ('Все столбцы', 'full', total)]:
            with page.expect_download() as event:
                page.get_by_role('button', name=f'{name} ({count})', exact=True).click()
            file = event.value
            assert file.suggested_filename == f'{kind}-{variant}.csv'
            raw = file.path().read_bytes()
            assert raw.startswith(b'\xef\xbb\xbf') and raw.endswith(b'\r\n')
            header, = csv.reader(raw.decode('utf-8-sig').splitlines(), delimiter=';')
            assert len(header) == len(set(header)) == count and all(header)
    page.get_by_role('combobox', name='Данные').select_option('kip')
    expect(page.get_by_text('Только обязательные (2)', exact=True)).to_be_visible()


def check_books(page, url):
    paths = [os.environ.get(f'ASUOPT_{kind}_TEST_FILE') for kind in ('KIP', 'ZRA', 'P7')]
    if not all(paths):
        return False
    # Only the disposable Go instance receives the files. Keep local names out of reports.
    files = [dict(name=f'book-{i}.xlsx', buffer=Path(path).read_bytes(),
                  mimeType='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
             for i, path in enumerate(paths)]
    page.get_by_role('button', name='Книги Excel').click()
    panel = page.get_by_role('region', name='Импорт книг Excel')

    def preview():
        panel.get_by_label('Файлы Excel').set_input_files(files)
        panel.get_by_role('button', name='Проверить книги').click()
        expect(panel.get_by_text('Предпросмотр · ошибок 0', exact=False)).to_be_visible(timeout=30000)

    def tab(label):
        panel.get_by_role('button', name=label, exact=True).click()

    def check_registry(count):
        registry = page.context.new_page()
        try:
            registry.goto(url+'/?project=1&section=devices')
            expect(registry.get_by_text(f'Позиций в реестре · {count}', exact=True)).to_be_visible()
        finally:
            registry.close()

    preview()
    check_registry(1)
    for profile in ('Перечень КИП', 'Перечень ЗРА', 'П7'):
        expect(panel.get_by_text('Определён профиль · ' + profile, exact=True)).to_be_visible()
    expect(panel.get_by_text(re.compile(r'^Скрытых строк — [1-9]'))).to_be_visible()
    expect(panel.get_by_label('Строка заголовков').first).to_have_value('2')
    panel.get_by_text('Столбцы и первые строки', exact=False).first.click()
    expect(panel.get_by_label('Позиционное обозначение ОТХ')).to_have_value('6')
    panel.get_by_text('Столбцы и первые строки', exact=False).first.click()
    expect(panel.get_by_text('Предупреждение', exact=True).first).to_be_visible()
    apply = panel.get_by_role('button', name='Применить импорт')
    expect(apply).to_be_disabled()
    tab('Сопоставление · 577')
    panel.get_by_label('Фильтр строк').select_option('Только компонент')
    expect(panel.get_by_text('Найдено · 81', exact=True)).to_be_visible()
    panel.get_by_label('Только составные тэги').check()
    expect(panel.get_by_label('Основной тэг, строка').first).to_be_enabled()
    tab('Оборудование · 579')
    expect(panel.get_by_text('Иерархия', exact=True)).to_be_visible()
    tab('Шаблоны П7 · 168')
    expect(panel.get_by_text('Шаблон тэга', exact=True)).to_be_visible()
    tab('Сигналы · 1315')
    panel.get_by_label('Фильтр строк').select_option('NET')
    expect(panel.get_by_text('Найдено · 9', exact=True)).to_be_visible()
    tab('Шкафы и модули · 15')
    expect(panel.get_by_text('Резерв · 20%', exact=False)).to_be_visible()
    expect(panel.locator('tfoot td').nth(1)).to_have_text('650')
    panel.get_by_label('Предупреждения проверены').check()
    apply.click()
    expect(panel.get_by_text('Импорт выполнен', exact=False)).to_be_visible(timeout=30000)
    downloads = panel.get_by_role('button', name='Скачать с данными проекта')
    expect(downloads).to_have_count(3)
    check_registry(845)
    tab('История · 1')
    expect(panel.get_by_role('cell', name='engineer')).to_be_visible()
    for i in range(3):
        with page.expect_download() as event:
            downloads.nth(i).click()
        file = event.value
        assert file.suggested_filename.endswith('.xlsx')
        with zipfile.ZipFile(file.path()) as book:
            assert book.testzip() is None and 'xl/workbook.xml' in book.namelist()
    panel.get_by_label('Резерв, %').fill('35')
    tab('Пересчитать')
    tab('Шкафы и модули · 15')
    expect(panel.get_by_text('Резерв · 35%', exact=False)).to_be_visible()
    panel.get_by_label('Резерв, %').fill('')
    preview()
    tab('Изменения · 0')
    expect(panel.get_by_text('Нет записей.', exact=True)).to_be_visible()
    return True


with tempfile.TemporaryDirectory() as tmp:
    work = Path(tmp).resolve()/'workspace'
    password = secrets.token_urlsafe(18)
    subprocess.run([GO,'--init',work,'--admin','engineer','--email','engineer@example.test'],
                   input=password.encode(),check=True)
    with serve(work,True,True) as url, sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.getenv('PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH'))
        context = browser.new_context(locale='ru-RU')
        page = context.new_page()
        errors = []
        page.on('pageerror',lambda exc:errors.append(str(exc)))
        page.goto(url)
        page.locator('input[autocomplete=username]').fill('engineer')
        page.locator('input[type=password]').fill(password)
        page.locator('button[type=submit]').click()
        page.get_by_role('button',name='Управление проектами').click()
        page.get_by_text('Создать проект',exact=True).click()
        page.locator('.ant-modal input').nth(0).fill('Стенд')
        page.locator('.ant-modal input').nth(1).fill('GO')
        page.locator('.ant-modal button[type=submit]').click()
        page.get_by_text('GO · Стенд',exact=True).click()
        expect(page.locator('h1').first).to_contain_text('Устройства')
        page.goto(url+'/?project=1&section=import')
        check_csv_templates(page)
        page.get_by_label('Файл CSV').set_input_files(dict(name='devices.csv',mimeType='text/csv',
            buffer='Обозначение,Тип устройства,Описание\nTT-01,Термопара,Тест\n'.encode()))
        page.get_by_text('Проверить',exact=True).click()
        page.get_by_text('Применить (1)',exact=True).click()
        expect(page.get_by_text('Добавлено 1',exact=False)).to_be_visible()
        page.goto(url+'/?project=1&section=devices')
        page.get_by_label('Выбрать TT-01').check()
        page.get_by_text('Выбрано · 1',exact=True).click()
        page.get_by_text('Изменить общее поле',exact=True).click()
        page.get_by_label('Новое значение').fill('AREA-11')
        page.get_by_text('Применить ко всем',exact=True).click()
        expect(page.locator('tbody')).to_contain_text('AREA-11')
        page.goto(url+'/?project=1&section=signals')
        expect(page.get_by_text('Добавить сигнал',exact=True)).to_be_visible()
        page.goto(url+'/?project=1&section=import')
        checked_books = check_books(page, url)
        check_pdf_viewer(page, url)
        check_document_review(page, url)
        assert not errors,errors
        context.close()
        browser.close()
        print('Clean Go install, project creation, CSV templates, preview/apply, batch update and signal registry passed.')
    if checked_books:
        # The Windows pilot holds an exclusive lock until shutdown.
        with closing(sqlite3.connect((work/'server/database.sqlite').as_uri() + '?mode=ro', uri=True)) as db:
            totals = tuple(db.execute(f'SELECT count(*) FROM {table} WHERE project_id=1').fetchone()[0]
                           for table in ('device_references', 'assignments', 'workbook_sources', 'workbook_revisions'))
            assert totals == (845, 1315, 3, 1), totals
        print('Three local workbooks: preview, diagnostics, mapping, I/O, apply, exports and repeat preview passed.')
