"""Isolated Windows synthetic PDF shutdown reproduction, never the staging database."""
import base64, hashlib, hmac, http.client, json, os, queue, signal, socket, sqlite3, subprocess, sys, tempfile, threading, time, urllib.parse
from pathlib import Path
import fitz
EXTRACT=Path(__file__).resolve().parents[1]/"server/src/workers/extract_pdf_text.py"
SECRET="isolated-windows-active-comparison-test-only"
def b64(x):return base64.urlsafe_b64encode(x).rstrip(b"=")
def jwt():
    p=b64(b'{"alg":"HS256","typ":"JWT"}')+b"."+b64(json.dumps({"id":1,"exp":int(time.time())+300}).encode())
    return (p+b"."+b64(hmac.new(SECRET.encode(),p,hashlib.sha256).digest())).decode()
def rows(db):
    c=sqlite3.connect(db.as_uri()+"?mode=ro",uri=True)
    try:return c.execute("SELECT id,status,report_json,warnings FROM document_comparisons ORDER BY id").fetchall()
    finally:c.close()
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def pdf(text):
    doc=fitz.open()
    try:
        p=doc.new_page();p.insert_text((80,80),text)
        return doc.tobytes()
    finally: doc.close()

def seed(tmp):
    db=tmp/"database.sqlite"
    files=tmp/"uploads/documents"
    files.mkdir(parents=True)
    base=pdf("Synthetic Windows shutdown revision A")
    (files/"base.pdf").write_bytes(base)
    c=sqlite3.connect(db)
    try:
        c.executescript("""
CREATE TABLE users(id INTEGER PRIMARY KEY,username TEXT,email TEXT,role TEXT,is_active INTEGER);
INSERT INTO users VALUES(1,'fixture-user','test@example.test','user',1);
CREATE TABLE documents(id INTEGER PRIMARY KEY,project_id INTEGER,name TEXT,description TEXT,
                       created_by INTEGER,created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                       updated_at DATETIME DEFAULT CURRENT_TIMESTAMP);
INSERT INTO documents(id,project_id,name,created_by) VALUES(1,1,'Synthetic drawing',1);
CREATE TABLE document_versions(id INTEGER PRIMARY KEY,document_id INTEGER,version_number INTEGER,
    filename TEXT,storage_path TEXT,mime_type TEXT,file_size INTEGER,change_comment TEXT,uploaded_by INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE document_comparisons(id INTEGER PRIMARY KEY,document_id INTEGER,base_version_id INTEGER,
    target_version_id INTEGER,status TEXT,report_text TEXT,report_json TEXT,warnings TEXT,artifacts_path TEXT,
    started_at DATETIME,finished_at DATETIME,created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
""")
        c.execute("INSERT INTO document_versions(id,document_id,version_number,filename,storage_path,"
                  "mime_type,file_size,uploaded_by) VALUES(1,1,1,'base.pdf','uploads/documents/base.pdf','application/pdf',?,1)",(len(base),))
        c.commit()
    finally: c.close()
    return db

def main(binary, tmp):
    db=seed(tmp)
    (tmp/".asuopt-synthetic-fixture").write_bytes(b"AsuOpt synthetic Go benchmark\n")
    assert rows(db)==[]
    originals={p.relative_to(tmp):sha(p) for p in (tmp/"uploads").rglob("*") if p.is_file()}
    work=tmp/"worker";work.mkdir()
    marker=work/"started"; release=work/"release"
    code=f"""from pathlib import Path
import time,runpy
Path({str(marker)!r}).write_text('started')
deadline=time.monotonic()+15
while not Path({str(release)!r}).exists():
    if time.monotonic()>deadline: raise RuntimeError('test did not release worker')
    time.sleep(.02)
runpy.run_path({str(EXTRACT)!r},run_name='__main__')
"""
    (work/"extract_pdf_text.py").write_text(code,encoding="utf-8")
    (work/"render_pdf_page.py").write_text("# not invoked by shutdown test\n",encoding="utf-8")
    payload=pdf("Synthetic Windows shutdown revision B")
    env=dict(os.environ,ASUOPT_GO_JWT_SECRET=SECRET)
    env["PATH"]=str(Path(sys.executable).parent)+os.pathsep+env["PATH"]
    args=[str(binary),"--db",str(db),"--write-fixture","--pdf-worker",str(work/"render_pdf_page.py")]
    child=subprocess.Popen(args,env=env,creationflags=subprocess.CREATE_NEW_PROCESS_GROUP,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,encoding="utf-8",errors="replace")
    out=queue.Queue()
    def read():
        for line in child.stdout:out.put(line.rstrip())
        out.put(None)
    threading.Thread(target=read,daemon=True).start()
    try:
        until=time.monotonic()+30
        while True:
            line=out.get(timeout=max(.05,until-time.monotonic()))
            if line is None:raise RuntimeError("Go exited before ready")
            if line.startswith("READY http://127.0.0.1:"):break
            if time.monotonic()>until:raise RuntimeError("startup timeout")
        url=urllib.parse.urlsplit(line.split(" ",1)[1])
        conn=http.client.HTTPConnection(url.hostname,url.port,timeout=10)
        sep="AsuOptWindowsSyntheticBoundary"
        body=(f"--{sep}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"second.pdf\"\r\nContent-Type: application/pdf\r\n\r\n".encode()+payload+f"\r\n--{sep}--\r\n".encode())
        conn.request("POST","/api/documents/1/versions",body,{"Authorization":"Bearer "+jwt(),"Content-Type":"multipart/form-data; boundary="+sep})
        resp=conn.getresponse();raw=resp.read();conn.close()
        assert resp.status==201,(resp.status,raw)
        result=json.loads(raw);jid=result["comparisonId"]
        until=time.monotonic()+12
        while not marker.is_file() and time.monotonic()<until:
            if child.poll() is not None:raise RuntimeError("Go exited before worker start")
            time.sleep(.025)
        assert marker.is_file() and rows(db)[0][0:2]==(jid,"RUNNING"),rows(db)
        child.send_signal(signal.CTRL_BREAK_EVENT)
        time.sleep(.25)
        survived=child.poll() is None
        release.write_text("go")
        code=child.wait(timeout=25)
        with socket.socket() as sock:
            sock.settimeout(2)
            assert sock.connect_ex((url.hostname,url.port))!=0
        observed=rows(db)
        assert len(observed)==1 and observed[0][0]==jid
        integrity=sqlite3.connect(db.as_uri()+"?mode=ro",uri=True)
        try:assert integrity.execute("PRAGMA integrity_check").fetchone()==("ok",)
        finally:integrity.close()
        assert all(sha(tmp/p)==h for p,h in originals.items())
        newfiles=[p for p in (tmp/"uploads").rglob("*.pdf") if p.relative_to(tmp) not in originals]
        assert len(newfiles)==1 and newfiles[0].read_bytes()==payload
        report=json.loads(observed[0][2])
        outcome={"processSurvivedUntilRelease":survived,"exitCode":code,"status":observed[0][1],"changedPages":report.get("changedPages"),"warnings":observed[0][3]}
        print(json.dumps(outcome,ensure_ascii=False),flush=True)
        assert survived and code==0 and observed[0][1]=="DONE" and report["changedPages"]>=1
        print("WINDOWS_ACTIVE_PDF_SHUTDOWN_PASS",flush=True)
    finally:
        if child.poll() is None:
            child.terminate();child.wait(timeout=10)
        child.stdout.close()
if __name__=="__main__":
    binary=Path(sys.argv[1]).resolve(strict=True)
    if sys.platform!="win32":raise RuntimeError("Native Windows console required")
    if len(sys.argv)==2:
        info=subprocess.STARTUPINFO()
        info.dwFlags|=subprocess.STARTF_USESHOWWINDOW
        info.wShowWindow=subprocess.SW_HIDE
        r=subprocess.run([sys.executable,"-X","utf8","-B",__file__,str(binary),"--controller"],creationflags=subprocess.CREATE_NEW_CONSOLE,startupinfo=info,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,encoding="utf-8",errors="replace",timeout=120)
        print(r.stdout,end="")
        sys.exit(r.returncode)
    assert sys.argv[2:]==["--controller"]
    with tempfile.TemporaryDirectory(prefix="asuopt-windows-active-") as tmp:
        # Windows runners can expose TEMP through a short-name or junction.
        # Use the real directory; keep Go's exact non-symlink guard intact.
        main(binary,Path(tmp).resolve(strict=True))
