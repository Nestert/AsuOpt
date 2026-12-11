"""Disposable demo, no interaction with a running workspace."""
import os
import sys
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from engineering_water import Water
from pilot import serve


def check():
    case = Water('test_workflow')
    try:
        case.setUp()
        pid = case.water().split('/')[2]
        with serve(case.dest, True, True) as url, sync_playwright() as p:
            browser = p.chromium.launch(executable_path=os.getenv('PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH'))
            page = browser.new_page(locale='ru-RU')
            page.set_default_timeout(12000)
            errors = []
            page.on('pageerror', lambda exc: errors.append(str(exc)))
            start = f'{url}/?project={pid}&section='
            page.goto(start+'quality')
            page.locator('input[autocomplete=username]').fill('bench-user-19')
            page.locator('input[type=password]').fill('synthetic-only')
            page.locator('button[type=submit]').click()
            expect(page.locator('h1').first).to_contain_text('Проверка проекта')
            page.get_by_text('Нормы сигналов', exact=True).click()
            page.get_by_text('Задать', exact=True).first.click()
            page.locator('.ant-modal input').first.fill('1')
            page.locator('.ant-modal').get_by_text('Сохранить', exact=True).click()
            expect(page.get_by_text('Норма сохранена')).to_be_visible()
            page.get_by_text('Сравнение линий',exact=True).click()
            expect(page.get_by_text('Вне шаблона · 0')).to_be_visible()
            page.get_by_role('combobox',name='Эталонная линия').click()
            page.keyboard.press('Enter')
            expect(page.get_by_text('Сопоставлено линий · 4')).to_be_visible()
            page.get_by_text('Сверка PDF',exact=True).click()
            page.get_by_label('Документ PDF').select_option('1')
            page.get_by_label('Версия PDF').select_option('1')
            page.get_by_text('Сверить PDF',exact=True).click()
            expect(page.get_by_text('0–1,0 МПа',exact=True)).to_be_visible()
            page.get_by_label('Версия PDF').select_option('2')
            page.get_by_text('Сверить PDF',exact=True).click()
            page.get_by_label('Выбрать IN-01-PT · лист 1').check()
            page.get_by_text('Подтвердить связи (1)',exact=True).click()
            expect(page.get_by_text('Добавлено связей · 1')).to_be_visible()
            page.goto(start+'loops&loopQ=IN-01-PT')
            page.locator('.loop-table .record-name').first.click()
            expect(page.locator('.loop-summary .eng-link')).to_contain_text('лист 1')
            page.locator('#loop-nature').click()
            page.keyboard.press('Enter')
            page.locator('#loop-plc').fill('CPU-1')
            page.locator('#loop-cabinet').fill('ШУ-1')
            page.locator('.ant-drawer').get_by_text('Сохранить', exact=True).click()
            expect(page.get_by_text('Паспорт сохранён')).to_be_visible()
            page.reload()
            expect(page.locator('.loop-table')).to_contain_text('CPU-1')
            page.get_by_text('Обмен с EPLAN и TIA Portal',exact=True).click()
            expect(page.get_by_text('Нет физического канала')).to_be_visible()
            for width in (1440,390):
                page.set_viewport_size({'width':width,'height':850})
                for section,selector in [('quality&check=norms','.ant-table'),('loops','.loop-table'),
                  ('impact','.ant-empty'),('quality&check=pdf','.pdf-controls')]:
                    page.goto(start+section)
                    expect(page.locator(selector).first).to_be_visible()
                    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth && document.querySelector("main").scrollWidth<=document.querySelector("main").clientWidth+1'),(section,width)
            assert not errors,errors
            browser.close()
            print('Verified norms, line comparison, PDF, passport, exchange errors and mobile layout')
    finally:
        case.doCleanups()


if __name__ == '__main__':
    check()
