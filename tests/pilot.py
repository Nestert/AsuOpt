"""Isolated acceptance on the real Sequelize baseline. Requires a built server and Go binary."""
from pathlib import Path
import io, zipfile, hashlib, json, os, shutil, sqlite3, subprocess, sys, tempfile, unittest
import urllib.request, urllib.error
from contextlib import contextmanager, closing
ROOT = Path(__file__).resolve().parents[1]
PACKAGE = Path(os.environ['PILOT_PACKAGE']) if os.environ.get('PILOT_PACKAGE') else None
TOOL = (PACKAGE or ROOT)/'scripts/backup_workspace.py'
WORKER = (PACKAGE/'workers' if PACKAGE else ROOT/'server/src/workers')/'render_pdf_page.py'
GO = Path(os.environ.get('PILOT_BIN', ROOT/'backend-go/asuopt-go')).resolve()
def run(*args):
    subprocess.run([sys.executable, str(TOOL), *args], check=True, stdout=subprocess.DEVNULL)

@contextmanager
def serve(path, edit=False, web=False):
    cmd = [GO, '--restored', path, '--pdf-worker', WORKER]
    if edit:
        cmd.append('--edit')
    if web or PACKAGE:
        cmd.extend(['--web-root', PACKAGE/'web' if PACKAGE else ROOT/'client/build'])
    with subprocess.Popen(cmd, stdout=subprocess.PIPE, text=True) as process:
        try:
            line = process.stdout.readline().strip()
            assert line.startswith('READY '), line
            yield line.split()[1]
        finally:
            process.terminate()
            process.wait(timeout=12)

def seed(root, size=1):
    server = root/'server'
    shutil.copytree(ROOT/'server/dist', server/'dist')
    subprocess.run(['node','-e',"require('fs').symlinkSync(process.argv[1],process.argv[2],'junction')",
                    ROOT/'server/node_modules',server/'node_modules'],check=True)
    subprocess.run(['node', '-e', "require('./benchmarks/go_board_compare.cjs').seed(process.argv[1],0)", server],
                   cwd=ROOT, check=True, stdout=subprocess.DEVNULL)
    (server/'uploads/documents').mkdir(exist_ok=True, parents=True)
    with closing(sqlite3.connect(server/'database.sqlite')) as db:
        password = subprocess.check_output(['node','-e',"console.log(require('./server/node_modules/bcryptjs').hashSync('synthetic-only',4))"],cwd=ROOT,text=True).strip()
        db.execute('UPDATE users SET password=?', (password,))
        db.executemany("""INSERT INTO device_references(id,posDesignation,deviceType,project_id,createdAt,updatedAt)
            VALUES (?,?,'Датчик',1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)""",
            [(i, f'КИП-{i:05}',) for i in range(1, size+1)])
        db.execute("INSERT INTO kips(project_id,deviceReferenceId,createdAt,updatedAt) VALUES(1,1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)")
        db.execute("INSERT INTO signals(project_id,id,type,name,createdAt,updatedAt) VALUES(1,1,'AI','Давление',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)")
        db.execute("INSERT INTO projects(name,code,status,created_at,updated_at) VALUES('Архив','OLD','archived',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)")
        db.commit()

class Pilot(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.source = self.root/'source'
        self.dest = self.root/'Копия проекта'
        self.snap = self.root/'snapshot'
        seed(self.source, 10000 if self._testMethodName == 'test_registry' else 1)

    def prepare(self):
        run('backup', self.snap, '--workspace', self.source)
        run('pilot', self.snap, '--destination', self.dest)

    def request(self, route, body=None, status=200, method=None, binary=False, project=1):
        req = urllib.request.Request(self.url+'/api/'+route, method=method,
            data=None if body is None else json.dumps(body).encode(),
            headers={'X-AsuOpt-Project':str(project),'Authorization':'Bearer '+getattr(self,'token',''), 'Content-Type':'application/json'})
        try:
            response = urllib.request.urlopen(req, timeout=30)
        except urllib.error.HTTPError as e:
            response = e
        with response:
            content = response.read()
            self.assertEqual(response.status,status,(route,content[:240]))
            return content if binary else json.loads(content)

    def login(self,url,uid=19):
        self.url=url
        self.token=self.request('auth/login',{'username':f'bench-user-{uid}', 'password':'synthetic-only'})['token']

    def test_restore(self):
        run('backup',self.snap,'--workspace',self.source)
        # The Windows ANSI code page cannot represent the destination name.
        # Check the actual bytes returned to a caller redirecting stdout.
        output=subprocess.check_output([sys.executable,TOOL,'pilot',self.snap,'--destination',self.dest],
                                       env={**os.environ,'PYTHONIOENCODING':'cp1252'})
        self.assertIn(self.dest.name, output.decode('utf-8'))
        db = self.dest/'server/database.sqlite'
        before = hashlib.sha256(db.read_bytes()).hexdigest()
        with serve(self.dest) as url:
            self.login(url)
            if PACKAGE:
                with urllib.request.urlopen(url+'/',timeout=10) as response:
                    self.assertIn(b'id="root"',response.read())
            self.assertFalse(self.request('pilot')['writable'])
            self.request('projects',{},403)
            self.assertEqual({row['id'] for row in self.request('projects')},{1,2})
        self.assertEqual(before,hashlib.sha256(db.read_bytes()).hexdigest())
        run('restore',self.snap,'--destination',self.root/'rollback')
        self.assertEqual((self.root/'rollback/server/database.sqlite').read_bytes(),
                         (self.snap/'server/database.sqlite').read_bytes())

    def test_mismatched_identity_and_damaged_snapshot(self):
        # Numeric equality without a matching designation is never a valid join.
        with closing(sqlite3.connect(self.source/'server/database.sqlite')) as db:
            db.execute("""INSERT INTO devices(systemCode,equipmentCode,lineNumber,cabinetName,id,deviceDesignation,
                deviceType,project_id,createdAt,updatedAt) VALUES('','','','',1,'ДРУГОЙ','AI',1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)""")
            db.execute("""INSERT INTO device_signals(project_id,deviceId,signalId,count,createdAt,updatedAt)
                VALUES(1,1,1,2,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)""")
            db.commit()
        self.prepare()
        with serve(self.dest) as url:
            self.login(url)
            self.assertEqual(self.request('pilot')['unresolved'],1)
            self.assertEqual(self.request('v2/projects/1/devices/1')['assignments'],[])
        result=subprocess.run([GO,'--restored',self.dest,'--edit','--pdf-worker',
            WORKER],capture_output=True,timeout=15)
        self.assertNotEqual(result.returncode,0)
        self.assertIn(b'unresolved legacy links',result.stderr)
        with (self.snap/'server/database.sqlite').open('ab') as file:
            file.write(b'broken')
        result=subprocess.run([sys.executable,TOOL,'pilot',self.snap,'--destination',self.root/'broken'],capture_output=True)
        self.assertNotEqual(result.returncode,0)
        self.assertFalse((self.root/'broken').exists())

    def test_registry(self):
        self.prepare()
        with serve(self.dest,True) as url:
            self.login(url)
            base='v2/projects/1/'
            result=self.request(base+'devices?offset=9990&limit=50')
            self.assertEqual((result['total'],len(result['items'])),(10000,10))
            self.assertEqual(self.request(base+'devices?q=00001')['total'],1)
            self.assertEqual(self.request(base+'devices?q=%D0%BA%D0%B8%D0%BF-00001')['total'],1)
            row=self.request(base+'devices/1')
            self.assertEqual(row['revision'],1)
            change={'revision':1,'reference':{'description':'Новый'},'kip':{'manufacturer':'Завод'},
                    'assignments':[{'signalId':1,'count':3}]}
            self.request(base+'devices/1',dict(change,assignments=[{'signalId':999,'count':1}]),400,'PUT')
            self.assertEqual(self.request(base+'devices/1'),row)
            self.request(base+'devices/1',change,200,'PUT')
            self.request(base+'devices/1',change,409,'PUT')
            self.request('v2/projects/2/devices/1',status=404)
            self.request('v2/projects/2/devices/1',change,403,'PUT')
            self.assertEqual(self.request(base+'devices/1')['kip']['manufacturer'],'Завод')
            self.assertEqual(self.request(base+'devices')['totals']['AI'],3)
            data=self.request(base+'export?scope=selected&ids=1',binary=True)
            sheet=zipfile.ZipFile(io.BytesIO(data)).read('xl/worksheets/sheet1.xml').decode()
            self.assertIn('КИП-00001',sheet)
            self.assertNotIn('КИП-00002',sheet)
            self.request(base+'export?scope=selected&ids=999999',status=400)
            self.assertEqual(len(self.request(base+'devices/1')['history']),1)

    def test_issues(self):
        import fitz
        dbfile=self.source/'server/database.sqlite'
        with closing(sqlite3.connect(dbfile)) as db:
            db.execute("INSERT INTO documents VALUES (1,1,'Схема',NULL,19,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)")
            for version in [1,2]:
                file=f'uploads/documents/v{version}.pdf'
                with fitz.open() as pdf:
                    pdf.new_page()
                    pdf.save(dbfile.parent/file)
                db.execute("""INSERT INTO document_versions(id,document_id,version_number,filename,storage_path,created_at)
                    VALUES(?,1,?,'Схема.pdf',?,CURRENT_TIMESTAMP)""",(version,version,file))
            db.execute("""INSERT INTO document_reviews VALUES(2,'Б',NULL,'[19]','[1]','[]','in_review',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)""")
            db.execute("""INSERT INTO document_annotations VALUES(1,1,1,'stroke','[]','Проверить',1,CURRENT_TIMESTAMP)""")
            db.execute("""INSERT INTO document_remarks VALUES(1,19,'open',NULL,NULL,NULL,'[]',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)""")
            db.commit()
        self.prepare()
        base='v2/projects/1/'
        with serve(self.dest,True) as url:
            self.login(url)
            self.request('documents/1',status=404,project=2)
            self.request('documents/1/versions/2/download',status=404,project=2)
            self.assertTrue(self.request('documents/1/versions/2/pages/1',binary=True).startswith(b'\x89PNG'))
            self.assertEqual(self.request(base+'tasks')['items'][0]['page'],1)
            patch={'revision':1,'links':[{'versionId':2,'page':1}], 'assignments':[{'signalId':1,'count':2}]}
            self.request(base+'devices/1',patch,method='PUT')
            self.assertEqual(self.request(base+"documents/1/devices")["items"][0]["id"],1)
            self.login(url,1)
            self.request('documents/1/versions/2/review/decision',{'decision':'approved','comment':''})
            self.request(base+'issues',{'token':'x','comment':''},403)
            self.login(url)
            preview=self.request(base+'quality')
            self.assertTrue(any(i.get('page')==1 for i in preview['items']))
            self.request(base+'issues',{'token':preview['token'],'comment':'Ошибка'},409)
        with closing(sqlite3.connect(self.dest/'server/database.sqlite')) as db:
            db.execute("UPDATE document_remarks SET status='closed'")
            db.commit()
        with serve(self.dest,True) as url:
            self.login(url)
            ready=self.request(base+'quality')
            self.assertEqual(ready['items'],[])
            create={'token':ready['token'],'comment':'Первая выдача'}
            self.assertEqual(self.request(base+'issues',create)['number'],1)
            self.request(base+'issues',create,409)
            original=self.request(base+'issues/1',binary=True)
            with zipfile.ZipFile(io.BytesIO(original)) as z:
                self.assertIn('05_Чертежи/1_v2_Схема.pdf',z.namelist())
                self.assertIn('06_Отчет_проверки.pdf',z.namelist())
                for name,digest in json.loads(z.read('manifest.json'))['files'].items():
                    self.assertEqual(hashlib.sha256(z.read(name)).hexdigest(),digest)
            stale=self.request(base+'quality')['token']
            self.request(base+'devices/1',{'revision':2,'reference':{'description':'Изменено'}},method='PUT')
            self.request(base+'issues',{'token':stale,'comment':''},409)
            self.assertEqual(self.request(base+'issues/1',binary=True), original)
            token=self.request(base+'quality')['token']
            self.request(base+'issues',{'token':token,'comment':'Корректировка'})
            self.assertTrue(self.request(base+'issues/2/compare?base=1')['items'])
            copy=self.request(base+'copy',{'name':'Копия','code':'COPY'})
            other='v2/projects/'+str(copy['id'])+'/'
            new_id=self.request(other+'devices')['items'][0]['id']
            self.assertNotEqual(new_id,1)
            self.assertEqual(self.request(other+'devices/'+str(new_id))['AI'],2)
            self.assertEqual(self.request(other+'issues')['items'],[])
            self.assertNotEqual(self.request(other+'catalog')['documents'][0]['versionId'],2)
        with serve(self.dest) as url:
            self.login(url)
            self.assertEqual(self.request(base+'issues/1',binary=True),original)
        run('backup',self.root/'new','--workspace',self.dest)
        run('restore',self.root/'new','--destination',self.root/'recovered')
        with serve(self.root/'recovered') as url:
            self.login(url)
            self.assertEqual(self.request(base+'issues/1',binary=True),original)

if __name__ == '__main__':
    unittest.main()
