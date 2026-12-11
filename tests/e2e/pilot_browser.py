"""One browser session. Uses only the disposable Sequelize seed."""
import os, sys, tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from pilot import seed,run,serve

with tempfile.TemporaryDirectory() as directory:
    base=Path(directory).resolve()
    seed(base/'source',80)
    run('backup',base/'backup','--workspace',base/'source')
    run('pilot',base/'backup','--destination',base/'pilot')
    with serve(base/'pilot',True,True) as url,sync_playwright() as p:
        browser=p.chromium.launch(executable_path=os.getenv("PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH"))
        page=browser.new_page(locale='ru-RU')
        errors=[]
        page.on('pageerror',lambda exc: errors.append(str(exc)))
        page.goto(url+'/?project=1')
        page.locator('input[autocomplete=username]').fill('bench-user-19')
        page.locator('input[type=password]').fill('synthetic-only')
        page.locator('button[type=submit]').click()
        expect(page.get_by_text('КИП-00001',exact=True).first).to_be_visible(timeout=12000)
        for width in (1440,1280,1024,768,390):
            page.set_viewport_size({'width':width,'height':850})
            for section,title in [('devices','Устройства'),('quality','Проверка проекта'),('tasks','Моя работа'),('issues','Выпуски')]:
                page.goto(url+'/?project=1&section='+section)
                expect(page.locator('h1').first).to_contain_text(title)
                expect(page.locator('.engineering')).to_be_visible()
                page.wait_for_timeout(250)
                assert page.evaluate("document.documentElement.scrollWidth <= innerWidth && document.querySelector('main').scrollWidth <= document.querySelector('main').clientWidth+1"), (width,section)
                if len(sys.argv)>1:
                    page.screenshot(path=str(Path(sys.argv[1])/f'{section}-{width}.png'))
        page.goto(url+'/?project=1&section=devices')
        page.get_by_text('КИП-00001',exact=True).first.click()
        page.get_by_label('Описание',exact=True).fill('Проверка карточки')
        page.get_by_role('button',name='Сохранить',exact=True).click()
        expect(page.get_by_text('Проверка карточки',exact=True).first).to_be_visible()
        page.reload()
        expect(page.get_by_text('Проверка карточки',exact=True).first).to_be_visible()
        assert not errors,errors
        browser.close()
        print('Desktop and mobile acceptance passed')
