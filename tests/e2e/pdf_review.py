"""Browser smoke test, TypeScript baseline or Go on a new disposable fixture."""
from contextlib import ExitStack
import hashlib
import http.client
import http.server
import re
import shutil
import threading
import os
from pathlib import Path
import subprocess
import tempfile
import time
import urllib.request

import fitz
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[2]
BASE = "http://localhost:3000"
GO_MODE = os.environ.get("ASUOPT_E2E_BACKEND") == "go"
DIRECT_GO = GO_MODE and os.environ.get("ASUOPT_E2E_DIRECT") == "1"
API = BASE + "/api" if GO_MODE else "http://localhost:3001/api"
PASSWORD = "Synthetic-test-only-2026!"


def wait_for(url, process):
    for _ in range(120):
        if process.poll() is not None:
            raise RuntimeError(f"Service exited: {process.returncode}")
        try:
            urllib.request.urlopen(url, timeout=1).close()
            return
        except OSError:
            time.sleep(.25)
    raise RuntimeError(f"Service not ready: {url}")


def checked(response):
    assert response.ok, f"HTTP {response.status}: {response.text()}"
    return response.json()


def synthetic_pdf():
    doc = fitz.open()
    for width, height, rotation in [(3370, 2384, 0), (1190, 842, 90)]:
        page = doc.new_page(width=width, height=height)
        page.draw_rect(fitz.Rect(width*.1, height*.1, width*.25, height*.25))
        page.insert_text((width*.11, height*.13), "XT-001", fontsize=7.1)
        page.set_rotation(rotation)
    data = doc.tobytes()
    doc.close()
    return data


def stop(process):
    process.terminate()
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait()


def main():
    data = synthetic_pdf()
    with ExitStack() as stack:
        logs = stack.enter_context(tempfile.TemporaryDirectory())
        def start(command, cwd, env):
            log = stack.enter_context(open(Path(logs) / f"{cwd.name}.log", "w+"))
            process = subprocess.Popen(command, cwd=cwd, env=env, stdout=log, stderr=log)
            stack.callback(stop, process)
            return process

        if GO_MODE:
            fixture = Path(stack.enter_context(tempfile.TemporaryDirectory())).resolve()
            fixture_name = str(fixture)
            shutil.copytree(ROOT / "server" / "dist", fixture / "dist")
            (fixture / "node_modules").symlink_to(ROOT / "server" / "node_modules", target_is_directory=True)
            subprocess.run(["node", "-e",
                            "require('./benchmarks/go_board_compare.cjs').seed(process.argv[1],0).catch(e=>{console.error(e);process.exitCode=1})",
                            fixture_name], cwd=ROOT, check=True)
            (fixture / "uploads" / "documents").mkdir(parents=True, exist_ok=True)
            frontend_args = ["--web-root", str(ROOT / "client" / "build"), "--port", "3000"] if DIRECT_GO else []
            backend = start([str(ROOT / "backend-go" / "asuopt-go"), *frontend_args, "--db",
                             str(fixture / "database.sqlite"), "--write-fixture", "--pdf-worker",
                             str(ROOT / "server" / "src" / "workers" / "render_pdf_page.py")],
                            fixture, {**os.environ, "ASUOPT_GO_JWT_SECRET": "synthetic-browser-fixture-only-2026-test-secret"})
            for _ in range(120):
                if backend.poll() is not None:
                    raise RuntimeError(f"Go backend exited: {backend.returncode}")
                ready = re.search(r"READY http://127\.0\.0\.1:(\d+)", (Path(logs) / f"{fixture.name}.log").read_text())
                if ready:
                    break
                time.sleep(.25)
            else:
                raise RuntimeError("Go backend initialization did not complete")
            if DIRECT_GO:
                assert int(ready.group(1)) == 3000
                wait_for(BASE, backend)
            else:
                # Fixed loopback upstream; this is a test-only same-origin gateway.
                # The actual React browser makes HTTP requests to the Go handler;
                # no simulated or intercepted API responses. Production CORS and deployment are separate.
                port = int(ready.group(1))
                class Gateway(http.server.SimpleHTTPRequestHandler):
                    def __init__(self, *args, **kwargs):
                        super().__init__(*args, directory=str(ROOT / "client" / "build"), **kwargs)
                    def forward(self):
                        if not self.path.startswith("/api/"):
                            self.send_error(404)
                            return
                        length = int(self.headers.get("Content-Length", "0"))
                        if length < 0 or length > 52 * 1024 * 1024:
                            self.send_error(413)
                            return
                        headers = {k: v for k, v in self.headers.items() if k.lower() in
                                   {"authorization", "content-type", "accept", "range", "if-none-match"}}
                        connection = http.client.HTTPConnection("127.0.0.1", port, timeout=60)
                        try:
                            connection.request(self.command, self.path, self.rfile.read(length), headers)
                            result = connection.getresponse()
                            body = result.read()
                            self.send_response(result.status)
                            for k, v in result.getheaders():
                                if k.lower() not in {"connection", "transfer-encoding", "content-length", "date", "server"}:
                                    self.send_header(k, v)
                            self.send_header("Content-Length", str(len(body)))
                            self.end_headers()
                            self.wfile.write(body)
                        finally:
                            connection.close()
                    def do_GET(self):
                        if self.path.startswith("/api/"):
                            self.forward()
                        else:
                            super().do_GET()
                    do_POST = do_PUT = do_DELETE = do_PATCH = forward
                gateway = http.server.ThreadingHTTPServer(("127.0.0.1", 3000), Gateway)
                thread = threading.Thread(target=gateway.serve_forever, daemon=True)
                thread.start()
                stack.callback(gateway.server_close)
                stack.callback(gateway.shutdown)
        else:
            # Keep the in-memory Node test database and all uploaded versions isolated.
            fixture = Path(stack.enter_context(tempfile.TemporaryDirectory())).resolve() / "server"
            shutil.copytree(ROOT / "server" / "dist", fixture / "dist")
            shutil.copytree(ROOT / "server" / "src" / "workers", fixture / "src" / "workers")
            (fixture / "node_modules").symlink_to(ROOT / "server" / "node_modules", target_is_directory=True)
            (fixture / "uploads" / "documents").mkdir(parents=True, exist_ok=True)
            backend = start(["node", "dist/server.js"], fixture,
                            {**os.environ, "NODE_ENV": "test", "PORT": "3001"})
            client = start(["python3", "-m", "http.server", "3000", "--bind", "127.0.0.1"],
                           ROOT / "client" / "build", os.environ.copy())
        try:
            if not GO_MODE:
                wait_for(BASE, client)
                for _ in range(120):
                    if backend.poll() is not None:
                        raise RuntimeError(f"Backend exited: {backend.returncode}")
                    if "Система полностью инициализирована" in (Path(logs) / "server.log").read_text():
                        break
                    time.sleep(.25)
                else:
                    raise RuntimeError("Backend initialization did not complete")
            print("Running browser suite with " + ("Go" if GO_MODE else "TypeScript"))
            with sync_playwright() as p:
                api = p.request.new_context(base_url=API)
                def register(name):
                    return checked(api.post(API + "/auth/register", data={
                        "username": name, "email": name + "@example.test", "password": PASSWORD}))
                owner = register("synthetic-owner")
                reviewer = register("synthetic-reviewer")
                headers = {"Authorization": "Bearer " + owner["token"]}
                project_id = 1
                doc = checked(api.post(API + "/documents", headers=headers, multipart={
                    "projectId": str(project_id), "name": "Synthetic A0 drawing",
                    "file": {"name": "synthetic-A0.pdf", "mimeType": "application/pdf", "buffer": data}
                }))
                document_id = doc["id"]
                version_id = doc["latestVersion"]["id"]
                fixture_path = fixture / "uploads" / "documents" / str(document_id) / "v1_synthetic-A0.pdf"
                stack.callback(fixture_path.unlink, missing_ok=True)
                endpoint = API + f"/documents/{document_id}/versions/{version_id}"
                checked(api.put(endpoint + "/review", headers=headers, data={
                    "revisionLabel": "A", "dueDate": None, "executorIds": [owner["user"]["id"]],
                    "reviewerIds": [reviewer["user"]["id"]], "status": "in_review"
                }))
                browser = p.chromium.launch(executable_path=os.getenv("PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH"))
                def open_registry(tab):
                    tab.get_by_role("button", name="Документация", exact=True).click()
                    tab.get_by_role("menuitem", name="Реестр документов", exact=True).click()
                page = browser.new_page(viewport={"width": 1600, "height": 1200})
                page.goto(BASE)
                page.get_by_placeholder("Имя пользователя").fill("synthetic-reviewer")
                page.get_by_placeholder("Пароль").fill(PASSWORD)
                with page.expect_response(lambda r: r.url == API + "/auth/login" and r.request.method == "POST") as login_response:
                    page.get_by_role("button", name="Войти").click()
                assert login_response.value.ok
                expect(page.get_by_role("button", name="Документация", exact=True)).to_be_visible()
                tag = "КИП-0007-ОЧЕНЬ-ДЛИННОЕ-ОБОЗНАЧЕНИЕ"
                page.get_by_role("button", name="Добавить", exact=False).first.click()
                create = page.get_by_role("dialog", name="Добавление нового устройства")
                create.get_by_label("Обозначение позиции").fill(tag)
                create.get_by_label("Тип устройства").fill("Датчик давления")
                create.get_by_role("button", name="Добавить", exact=True).click()
                select = page.get_by_role("checkbox", name="Выбрать " + tag, exact=True)
                select.check()
                expect(page.get_by_role("button", name="Закрыть карточку")).to_have_count(0)
                page.get_by_role("button", name=tag, exact=True).press("Enter")
                expect(select).to_be_checked()
                page.get_by_role("button", name="Редактировать", exact=True).click()
                editor = page.get_by_role("complementary", name="Карточка устройства")
                editor.get_by_label("Описание", exact=True).fill("Ввод давления")
                for width, height in [(1440, 900), (1280, 800), (1024, 768), (768, 1024), (390, 844), (1600, 1200)]:
                    page.set_viewport_size({"width": width, "height": height})
                    expect(editor.get_by_label("Описание", exact=True)).to_have_value("Ввод давления")
                    if width < 1200:
                        expect(page.get_by_role("dialog", name="Карточка устройства")).to_be_visible()
                    else:
                        expect(page.get_by_role("dialog", name="Карточка устройства")).to_have_count(0)
                    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
                page.once("dialog", lambda d: d.dismiss())
                page.get_by_role("button", name="Закрыть карточку").click()
                expect(editor.get_by_label("Описание", exact=True)).to_have_value("Ввод давления")
                editor.get_by_role("button", name="Сохранить", exact=True).click()
                expect(editor.get_by_text("Ввод давления", exact=True)).to_be_visible()
                page.reload()
                expect(editor.get_by_text("Ввод давления", exact=True)).to_be_visible()
                page.get_by_role("button", name="Закрыть карточку").click()
                print("Device browser smoke test passed: create, independent selection, keyboard, draft guard, edit, reload.")
                # Reload once to emulate returning to a signed-in workspace.
                page.reload()
                open_registry(page)
                row = page.get_by_role("row").filter(has_text="Synthetic A0 drawing")
                expect(row).to_be_visible(timeout=15000)
                if GO_MODE:
                    created=checked(api.post(API + "/devices", headers=headers, data={
                        "projectId":project_id,"systemCode":"IMPACT","equipmentCode":"EQ","lineNumber":"L1",
                        "cabinetName":"CAB-A","deviceDesignation":"IMPACT-DEVICE","deviceType":"Motor","description":"Synthetic impact device"
                    }))
                    matrix_button=page.get_by_role("button",name="Матрица влияния",exact=True)
                    expect(matrix_button).to_be_visible(timeout=15000)
                    matrix_button.click()
                    matrix=page.get_by_role("region",name="Матрица влияния изменений")
                    with page.expect_download() as download:
                        matrix.get_by_role("button",name="Сохранить текущий снимок").click()
                    snapshot_bytes=Path(download.value.path()).read_bytes()
                    checked(api.put(API + "/devices/"+str(created["id"]),headers=headers,data={"cabinetName":"CAB-B"}))
                    matrix.get_by_label("Файл исходного снимка").set_input_files({"name":"baseline.json","mimeType":"application/json","buffer":snapshot_bytes})
                    expect(matrix.get_by_text("Снимок выбран:",exact=True)).to_be_visible()
                    matrix.get_by_role("button",name="Сравнить с текущим").click()
                    expect(matrix.get_by_text("CAB-A → CAB-B",exact=True)).to_be_visible(timeout=15000)
                    impact_row=matrix.get_by_role("row").filter(has_text="Synthetic A0 drawing")
                    expect(impact_row.get_by_text("Связи неполны",exact=True)).to_be_visible()
                    # Add an explicit temporary link; no revision or remark is written.
                    matrix.get_by_role("combobox",name="Изменение",exact=True).click()
                    page.locator(".ant-select-dropdown:not(.ant-select-dropdown-hidden)").get_by_text(f"IMPACT-DEVICE · Устройство №{created['id']} · Шкаф · CAB-A → CAB-B",exact=True).click()
                    matrix.get_by_role("combobox",name="Документ",exact=True).click()
                    page.locator(".ant-select-dropdown:not(.ant-select-dropdown-hidden)").get_by_text("Synthetic A0 drawing",exact=True).click()
                    matrix.get_by_label("Основание связи").fill("Synthetic sheet 1")
                    matrix.get_by_role("checkbox",name="Связь проверена вручную").check()
                    add_link=matrix.get_by_role("button",name="Добавить связь")
                    expect(add_link).to_be_enabled(timeout=15000)
                    add_link.click()
                    matrix.get_by_role("button",name="Сравнить с текущим").click()
                    expect(impact_row.get_by_text("Требуется проверка",exact=True)).to_be_visible(timeout=15000)
                    impact_row.get_by_role("button",name="Открыть документ").click()
                    history=page.get_by_role("dialog",name="История версий: Synthetic A0 drawing")
                    expect(history).to_be_visible()
                    history.get_by_role("button",name="Close",exact=True).click()
                    page.once("dialog", lambda d: d.accept())
                    page.get_by_role("button",name="Реестр документов",exact=True).click()
                    checked(api.delete(API+"/devices/"+str(created["id"]),headers=headers))
                    print("GO_IMPACT_BROWSER_PASS: download/import snapshot, compare, temporary evidence and open revision")
                else:
                    expect(page.get_by_role("button",name="Матрица влияния",exact=True)).to_have_count(0)
                row.get_by_role("button", name="История версий").click()
                page.get_by_role("button", name="PDF", exact=True).click()
                modal = page.get_by_role("dialog", name="PDF: Synthetic A0 drawing · v1")
                expect(modal.get_by_alt_text("Страница 1")).to_be_visible()
                overlay = modal.get_by_label("Графические замечания")
                def draw(comment, x1=.10, y1=.10, x2=.22, y2=.20):
                    expect(overlay).to_be_visible()
                    # Measure a stable sheet before starting a stroke.
                    overlay.hover(trial=True)
                    box = overlay.bounding_box()
                    assert box is not None
                    def coords(x,y):
                        return box["x"] + box["width"]*x, box["y"] + box["height"]*y
                    page.mouse.move(*coords(x1,y1)); page.mouse.down()
                    page.mouse.move(*coords(x2,y2), steps=8); page.mouse.up()
                    modal.get_by_placeholder("Опишите замечание").fill(comment)
                    modal.get_by_role("button", name="Сохранить").click()
                    expect(modal.get_by_placeholder("Опишите замечание")).to_have_count(0)
                    expect(modal.get_by_text(comment, exact=True)).to_be_visible()
                draw("Rectangle remark")
                modal.get_by_role("button", name="+", exact=True).click()
                expect(modal.get_by_text("150%", exact=True)).to_be_visible()
                expect(modal.get_by_text("Rectangle remark", exact=True)).to_be_visible()
                modal.get_by_text("Карандаш", exact=True).click()
                draw("Freehand remark")
                modal.get_by_role("button", name="→", exact=True).click()
                expect(modal.get_by_alt_text("Страница 2")).to_be_visible()
                expect(modal.get_by_text("Rectangle remark", exact=True)).to_have_count(0)
                modal.get_by_role("button", name="←", exact=True).click()
                expect(modal.get_by_text("Freehand remark", exact=True)).to_be_visible()
                modal.get_by_role("button", name="Close", exact=True).click()
                page.get_by_role("button", name="PDF", exact=True).click()
                expect(modal.get_by_text("Rectangle remark", exact=True)).to_be_visible()
                expect(modal.get_by_text("Freehand remark", exact=True)).to_be_visible()
                annotations = checked(api.get(endpoint + "/pages/1/annotations", headers=headers))
                assert len(annotations) == 2
                for item, shape in zip(annotations, ["rectangle", "stroke"]):
                    assert item["shape"] == shape
                    first, last = item["points"][0], item["points"][-1]
                    assert abs(first["x"]-.10) < .01 and abs(first["y"]-.10) < .01, first
                    assert abs(last["x"]-.22) < .01 and abs(last["y"]-.20) < .01, last
                original = api.get(endpoint + "/download", headers=headers)
                assert original.ok and hashlib.sha256(original.body()).digest() == hashlib.sha256(data).digest()
                print("Browser smoke test passed: login, PDF, rectangle, stroke, zoom, pages, reopen, unchanged PDF.")
                # The first mark is assigned and resolved; the second stays open.
                modal.get_by_role("button", name="Close", exact=True).click()
                page.get_by_role("dialog", name="История версий: Synthetic A0 drawing").get_by_role("button", name="Close", exact=True).click()
                row.get_by_role("button", name="Замечания", exact=True).click()
                register = page.get_by_role("dialog", name="Замечания: Synthetic A0 drawing")
                expect(register.get_by_text("Открыто: 2", exact=True)).to_be_visible()
                first_card = register.locator(".ant-card").filter(has_text="Rectangle remark")
                first_card.get_by_role("button", name="Назначить ответственного").click()
                assign = page.get_by_role("dialog", name="Назначение ответственного")
                assign.get_by_role("combobox").select_option(label="synthetic-owner")
                assign.get_by_role("button", name="Сохранить", exact=True).click()
                expect(first_card.get_by_text("Ответственный: synthetic-owner", exact=True)).to_be_visible()
                reviewer_headers = {"Authorization": "Bearer " + reviewer["token"]}
                checked(api.post(endpoint + "/review/decision", headers=reviewer_headers, data={
                    "decision": "returned", "comment": "Correct the label"}))
                corrected = fitz.open(stream=data, filetype="pdf")
                corrected[1].insert_text((100, 100), "CORRECTED", fontsize=15)
                corrected_data = corrected.tobytes()
                corrected.close()
                new_version = checked(api.post(API + f"/documents/{document_id}/versions", headers=headers, multipart={
                    "changeComment": "Corrected tag",
                    "file": {"name": "synthetic-corrected.pdf", "mimeType": "application/pdf", "buffer": corrected_data}
                }))
                correction_path = fixture / "uploads" / "documents" / str(document_id) / "v2_synthetic-corrected.pdf"
                stack.callback(correction_path.unlink, missing_ok=True)
                owner_page = browser.new_page(viewport={"width": 1600, "height": 1200})
                owner_page.goto(BASE)
                owner_page.get_by_placeholder("Имя пользователя").fill("synthetic-owner")
                owner_page.get_by_placeholder("Пароль").fill(PASSWORD)
                owner_page.get_by_role("button", name="Войти").click()
                expect(owner_page.get_by_role("button", name="Документация", exact=True)).to_be_visible()
                owner_page.reload()
                open_registry(owner_page)
                owner_page.get_by_role("row").filter(has_text="Synthetic A0 drawing").get_by_role("button", name="Замечания", exact=True).click()
                owner_register = owner_page.get_by_role("dialog", name="Замечания: Synthetic A0 drawing")
                owner_card = owner_register.locator(".ant-card").filter(has_text="Rectangle remark")
                owner_card.get_by_role("button", name="Передать исправление").click()
                edit = owner_page.get_by_role("dialog", name="Передача исправления")
                edit.get_by_role("combobox").select_option(label="v2 · synthetic-corrected.pdf")
                edit.get_by_role("spinbutton").fill("2")
                edit.get_by_role("textbox").fill("Changed label on sheet 2")
                edit.get_by_role("button", name="Сохранить", exact=True).click()
                expect(owner_register.get_by_text("Ожидает проверки: 1", exact=True)).to_be_visible(timeout=15000)
                register.get_by_role("button", name="Обновить", exact=True).click()
                expect(register.get_by_text("Ожидает проверки: 1", exact=True)).to_be_visible()
                first_card.get_by_role("button", name="Подтвердить устранение").click()
                verify = page.get_by_role("dialog", name="Решение по замечанию")
                verify.get_by_role("textbox").fill("Verified on sheet 2")
                verify.get_by_role("button", name="Сохранить", exact=True).click()
                expect(register.get_by_text("Закрыто: 1", exact=True)).to_be_visible()
                expect(register.get_by_text("Открыто: 1", exact=True)).to_be_visible()
                remarks = checked(api.get(API + f"/documents/{document_id}/remarks", headers=headers))
                assert remarks["rows"][0]["remark"]["status"] == "closed"
                assert remarks["rows"][0]["remark"]["correctionVersionId"] == new_version["id"]
                assert remarks["rows"][1]["remark"] is None
                assert remarks["rows"][0]["points"] == annotations[0]["points"]
                print("Remark browser smoke test passed: assign, correction on new PDF sheet, verify, second remark remains open.")
                # Dashboard: current revision and cross-revision remarks; actual due-date and waiting filters.
                overdue = checked(api.post(API + "/documents", headers=headers, multipart={
                    "projectId": str(project_id), "name": "Synthetic overdue drawing",
                    "file": {"name": "synthetic-overdue.pdf", "mimeType": "application/pdf", "buffer": data}
                }))
                overdue_path = fixture / "uploads" / "documents" / str(overdue["id"]) / "v1_synthetic-overdue.pdf"
                stack.callback(overdue_path.unlink, missing_ok=True)
                checked(api.put(API + f'/documents/{overdue["id"]}/versions/{overdue["latestVersion"]["id"]}/review', headers=headers, data={
                    "revisionLabel": "B", "dueDate": "2000-01-01", "executorIds": [owner["user"]["id"]],
                    "reviewerIds": [reviewer["user"]["id"]], "status": "in_review"
                }))
                register.get_by_role("button", name="Close", exact=True).click()
                page.reload()
                open_registry(page)
                page.get_by_role("button", name="Доска контроля", exact=True).click()
                board = page.get_by_role("region", name="Доска контроля документации")
                row_a0 = board.get_by_role("row").filter(has_text="Synthetic A0 drawing")
                row_overdue = board.get_by_role("row").filter(has_text="Synthetic overdue drawing")
                expect(row_a0.get_by_text("Открыто: 1 · Проверка: 0", exact=True)).to_be_visible()
                expect(row_a0.get_by_text("Закрыто: 1", exact=True)).to_be_visible()
                expect(row_overdue.get_by_text("Просрочено", exact=True)).to_be_visible()
                expect(row_overdue.get_by_text("synthetic-reviewer", exact=True)).to_be_visible()
                expect(row_overdue.get_by_text("Решение по ревизии", exact=False)).to_be_visible()
                board.get_by_role("checkbox", name="Только просроченные").check()
                expect(row_overdue).to_be_visible()
                expect(row_a0).to_have_count(0)
                board.get_by_role("checkbox", name="Только просроченные").uncheck()
                board.get_by_role("checkbox", name="Мои задачи").check()
                expect(row_overdue).to_be_visible()
                expect(row_a0).to_be_visible()
                row_a0.get_by_role("button", name="Открыто: 1 · Проверка: 0").click()
                register = page.get_by_role("dialog", name="Замечания: Synthetic A0 drawing")
                expect(register.get_by_text("Закрыто: 1", exact=True)).to_be_visible()
                print("Control board browser smoke test passed: current versions, cross-revision remarks, overdue/my-task filters, open register.")
                # More than one server page; links from the board must open a document
                # not currently loaded in the registry table.
                register.get_by_role("button", name="Close", exact=True).click()
                page.get_by_role("button", name="Реестр документов", exact=True).click()
                for idx in range(51):
                    extra = checked(api.post(API + "/documents", headers=headers, multipart={
                        "projectId": str(project_id), "name": f"ZZ synthetic {idx:03d}",
                        "file": {"name": "synthetic-page.pdf", "mimeType": "application/pdf", "buffer": data}
                    }))
                    extra_path = fixture / "uploads" / "documents" / str(extra["id"]) / "v1_synthetic-page.pdf"
                    stack.callback(extra_path.unlink, missing_ok=True)
                page.reload()
                open_registry(page)
                expect(page.get_by_role("row").filter(has_text="ZZ synthetic 050")).to_be_visible()
                expect(page.get_by_role("row").filter(has_text="Synthetic A0 drawing")).to_have_count(0)
                page.get_by_role("button", name="Доска контроля", exact=True).click()
                board = page.get_by_role("region", name="Доска контроля документации")
                expect(board.get_by_role("row").filter(has_text="Synthetic A0 drawing")).to_be_visible()
                board.get_by_role("row").filter(has_text="Synthetic A0 drawing").get_by_role("button", name="Открыто: 1 · Проверка: 0").click()
                register = page.get_by_role("dialog", name="Замечания: Synthetic A0 drawing")
                expect(register.get_by_text("Закрыто: 1", exact=True)).to_be_visible()
                register.get_by_role("button", name="Close", exact=True).click()
                page.get_by_role("button", name="Реестр документов", exact=True).click()
                expect(board).not_to_be_visible()
                page.get_by_role("region", name="Реестр документов").locator(".ant-pagination-item[title='2']").click()
                expect(page.get_by_role("row").filter(has_text="Synthetic A0 drawing")).to_be_visible()
                print("Pagination browser smoke test passed: server pages and board link to document outside registry page.")
                browser.close()
        except BaseException:
            for log in Path(logs).glob("*.log"):
                print(f"--- {log.name} ---\n{log.read_text()[-10000:]}")
            raise


if __name__ == "__main__":
    main()
