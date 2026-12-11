"""Native Windows startup smoke, only temporary synthetic SQLite fixtures."""
import base64
import hashlib
import hmac
import json
import os
import queue
import signal
import sqlite3
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
import urllib.parse
from pathlib import Path

SECRET = "isolated-synthetic-go-windows-benchmark-only"
MARKER = b"AsuOpt synthetic Go benchmark\n"
def b64(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=")
def token():
    head = b64(b'{"alg":"HS256","typ":"JWT"}')
    body = b64(json.dumps({"id": 1, "exp": int(time.time())+300}).encode())
    content = head+b"."+body
    return (content+b"."+b64(hmac.new(SECRET.encode(), content, hashlib.sha256).digest())).decode()
def graceful_stop(child, url):
    # Signal only the newly created console process group, never PID 0.
    # terminate()/kill() are failure cleanup only.
    assert child.poll() is None, "Backend exited before requested shutdown"
    child.send_signal(signal.CTRL_BREAK_EVENT)
    assert child.wait(timeout=20) == 0, "CTRL_BREAK did not produce a clean exit"
    with socket.socket() as sock:
        sock.settimeout(2)
        endpoint = urllib.parse.urlsplit(url)
        assert sock.connect_ex((endpoint.hostname, endpoint.port)) != 0, "Listener remains open"

def smoke(binary, directory, write):
    directory.mkdir()
    db = directory/"database.sqlite"
    with sqlite3.connect(db) as conn:
        conn.executescript("CREATE TABLE users(id INTEGER PRIMARY KEY,username TEXT,email TEXT,role TEXT,is_active INTEGER); INSERT INTO users VALUES(1,'fixture-user','test@example.test','user',1);")
    conn.close()
    (directory/".asuopt-synthetic-fixture").write_bytes(MARKER)
    before = hashlib.sha256(db.read_bytes()).hexdigest()
    args = [str(binary), "--db", str(db)]
    if write:
        args.append("--write-fixture")
    env = dict(os.environ, ASUOPT_GO_JWT_SECRET=SECRET)
    with subprocess.Popen(args, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace", creationflags=subprocess.CREATE_NEW_PROCESS_GROUP) as child:
        out = queue.Queue()
        def read():
            for line in child.stdout:
                out.put(line)
            out.put(None)
        threading.Thread(target=read, daemon=True).start()
        try:
            deadline = time.monotonic()+30
            while True:
                line = out.get(timeout=max(0.1, deadline-time.monotonic()))
                if line is None:
                    raise RuntimeError("Go backend exited before ready")
                print(line.rstrip())
                if line.startswith("READY http://127.0.0.1:"):
                    url = line.strip().split(" ",1)[1]
                    break
                if time.monotonic()>=deadline:
                    raise RuntimeError("Startup deadline exceeded")
            request = urllib.request.Request(url+"/api/auth/me", headers={"Authorization": "Bearer "+token()})
            with urllib.request.urlopen(request, timeout=10) as response:
                user = json.load(response)
                assert response.status==200 and user=={"id":1,"username":"fixture-user","email":"test@example.test","role":"user"}, user
            graceful_stop(child, url)
        finally:
            if child.poll() is None:
                child.terminate()
                try:
                    child.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    child.kill()
                    child.wait(timeout=10)
    with sqlite3.connect(db) as conn:
        assert conn.execute("PRAGMA integrity_check").fetchone()==("ok",)
    conn.close()
    assert hashlib.sha256(db.read_bytes()).hexdigest()==before, "Read-only HTTP request changed fixture DB"
    print("WINDOWS_GRACEFUL_STOP_PASS", directory.name, "write-fixture" if write else "read-only")
def profile_smoke(binary, directory):
    directory.mkdir()
    data=directory/"data";data.mkdir()
    web=directory/"web";web.mkdir()
    worker=directory/"worker";worker.mkdir()
    db=data/"database.sqlite"
    with sqlite3.connect(db) as conn:
        conn.executescript("CREATE TABLE users(id INTEGER PRIMARY KEY,username TEXT,email TEXT,role TEXT,is_active INTEGER); INSERT INTO users VALUES(1,'fixture-user','test@example.test','user',1);")
    conn.close()
    (data/".asuopt-synthetic-fixture").write_bytes(MARKER)
    (web/"index.html").write_text("<html>synthetic preview</html>",encoding="utf-8")
    (worker/"render.py").write_text("# not invoked by this read-only smoke\n",encoding="utf-8")
    with socket.socket() as sock:
        sock.bind(("127.0.0.1",0))
        port=sock.getsockname()[1]
    profile={"schema":1,"mode":"synthetic-home-preview","database":"data/database.sqlite","frontend":"web","pdf_worker":"worker/render.py","port":port,"connections":2,"write_fixture":False}
    config=directory/"profile.json"
    config.write_text(json.dumps(profile),encoding="utf-8")
    before=hashlib.sha256(db.read_bytes()).hexdigest()
    env=dict(os.environ,ASUOPT_GO_JWT_SECRET=SECRET)
    for _ in range(2):  # restart the exact same profile on its existing port
        with subprocess.Popen([str(binary),"--profile",str(config)],env=env,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,encoding="utf-8",errors="replace", creationflags=subprocess.CREATE_NEW_PROCESS_GROUP) as child:
            try:
                url=f"http://127.0.0.1:{port}"
                for _ in range(100):
                    if child.poll() is not None:
                        raise RuntimeError("profile startup failed: "+child.stdout.read())
                    try:
                        with urllib.request.urlopen(url,timeout=1) as response:
                            assert response.status==200 and response.read()==b"<html>synthetic preview</html>"
                        break
                    except OSError:
                        time.sleep(.2)
                else:
                    raise RuntimeError("profile readiness timeout")
                request=urllib.request.Request(url+"/api/auth/me",headers={"Authorization":"Bearer "+token()})
                with urllib.request.urlopen(request,timeout=10) as response:
                    assert response.status==200 and json.load(response)["username"]=="fixture-user"
                graceful_stop(child, url)
            finally:
                if child.poll() is None:
                    child.terminate()
                    try:child.wait(timeout=10)
                    except subprocess.TimeoutExpired:child.kill();child.wait(timeout=10)
    assert hashlib.sha256(db.read_bytes()).hexdigest()==before
    print("WINDOWS_PROFILE_SMOKE_PASS: relative config, native frontend, authenticated read, graceful stop and same-port restart; no real data")


def main():
    binary=Path(sys.argv[1]).resolve(strict=True)
    if sys.platform != "win32":
        raise RuntimeError("Native Windows console test requires Windows")
    if len(sys.argv) == 2:
        # CI may run without an interactive console. Create an isolated console
        # for the controller; its Go children inherit that console in distinct
        # groups. Redirect output to the runner for explicit test evidence.
        result = subprocess.run(
            [sys.executable, "-X", "utf8", str(Path(__file__).resolve()), str(binary), "--console-worker"],
            creationflags=subprocess.CREATE_NEW_CONSOLE,
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
            encoding="utf-8", errors="replace", timeout=240,
        )
        print(result.stdout, end="")
        result.check_returncode()
        return
    if sys.argv[2:] != ["--console-worker"]:
        raise RuntimeError("Unexpected test arguments")
    with tempfile.TemporaryDirectory(prefix="asuopt-go-windows-") as directory:
        root=Path(directory)
        for i,name in enumerate(("ascii", "Проверка документов")):
            for write in (False,True):
                smoke(binary,root/(name+("-rw" if write else "-ro")),write)
        profile_smoke(binary,root/"profile")
    print("WINDOWS_FIXTURE_SMOKE_PASS=4 synthetic startup+authenticated read+graceful stop cases; no real data")
if __name__=="__main__":
    main()
