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
from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from pilot import GO, serve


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
