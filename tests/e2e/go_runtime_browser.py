"""First launch without a Node server or seeded database."""
import os
from pathlib import Path
import secrets
import subprocess
import sys
import tempfile
from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from pilot import GO, serve

with tempfile.TemporaryDirectory() as tmp:
    work = Path(tmp).resolve()/'workspace'
    password = secrets.token_urlsafe(18)
    subprocess.run([GO,'--init',work,'--admin','engineer','--email','engineer@example.test'],
                   input=password.encode(),check=True)
    with serve(work,True,True) as url, sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.getenv('PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH'))
        page = browser.new_page(locale='ru-RU')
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
        assert not errors,errors
        browser.close()
        print('Clean Go install, project creation, CSV preview/apply, batch update and signal registry passed.')
