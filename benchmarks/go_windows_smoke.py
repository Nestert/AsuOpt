"""Native Windows startup smoke, only temporary synthetic SQLite fixtures."""
import base64
import hashlib
import hmac
import json
import os
import queue
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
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
    with subprocess.Popen(args, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace") as child:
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
    print("PASS", directory.name, "write-fixture" if write else "read-only")
def main():
    binary=Path(sys.argv[1]).resolve(strict=True)
    with tempfile.TemporaryDirectory(prefix="asuopt-go-windows-") as directory:
        root=Path(directory)
        for i,name in enumerate(("ascii", "Проверка документов")):
            for write in (False,True):
                smoke(binary,root/(name+("-rw" if write else "-ro")),write)
    print("WINDOWS_FIXTURE_SMOKE_PASS=4 synthetic startup+authenticated read cases; no real data")
if __name__=="__main__":
    main()
