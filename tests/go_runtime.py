"""A fresh Go installation needs no TypeScript server, seed DB or shared password."""
import secrets
import sqlite3
import urllib.request
from contextlib import closing
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
import pilot
from pilot import GO, serve, run


class Runtime(unittest.TestCase):
    request = pilot.Pilot.request

    def test_admin_review_changes(self):
        with tempfile.TemporaryDirectory() as tmp:
            work = Path(tmp).resolve()/'review'
            password = secrets.token_urlsafe(18)
            subprocess.run([GO, '--init', work, '--admin', 'engineer', '--email', 'engineer@example.test'],
                           input=password.encode(), check=True)
            with serve(work, True) as self.url:
                admin = self.request('auth/login', dict(username='engineer', password=password))
                self.token = admin['token']
                self.request('projects', dict(name='Test', code='TST'), 201)
                owner, checker, other = [
                    self.request('auth/register', dict(username=name, email=name+'@example.test',
                                                       password=password), 201)
                    for name in ('owner', 'checker', 'other')]
                body = (b'--r\r\nContent-Disposition: form-data; name="name"\r\n\r\nSheet\r\n'
                        b'--r\r\nContent-Disposition: form-data; name="projectId"\r\n\r\n1\r\n'
                        b'--r\r\nContent-Disposition: form-data; name="file"; filename="sheet.txt"\r\n\r\nx\r\n--r--\r\n')
                req = urllib.request.Request(self.url+'/api/documents', data=body,
                    headers={'Authorization':'Bearer '+owner['token'], 'Content-Type':'multipart/form-data; boundary=r'})
                with urllib.request.urlopen(req, timeout=10) as res:
                    self.assertEqual(res.status, 201)
                path = 'documents/1/versions/1/review'
                a, b, c = [u['user']['id'] for u in (owner, checker, other)]
                def edit(user, status, executors, reviewers, code=200):
                    self.token = user['token']
                    return self.request(path, dict(revisionLabel='A', dueDate=None, executorIds=executors,
                                                  reviewerIds=reviewers, status=status), code, method='PUT')
                def decide(user, decision, code=200):
                    self.token = user['token']
                    return self.request(path+'/decision', dict(decision=decision, comment='Note'), code)

                edit(admin, 'approved', [a], [b], 400)
                edit(owner, 'in_review', [a], [b, c])
                partial = decide(checker, 'approved')
                edit(owner, 'in_review', [c], [b], 409)
                edit(admin, 'in_review', [a], [a], 400)
                edit(admin, 'in_review', [a], [], 400)
                edit(admin, 'in_review', [a], [999], 400)
                edit(admin, 'draft', [a], [b], 409)
                self.assertEqual(self.request(path), partial)
                swapped = edit(admin, 'in_review', [b], [a, c])
                self.assertEqual(swapped['decisions'], partial['decisions'])
                self.assertEqual(swapped['status'], 'in_review')
                decide(checker, 'approved', 403)
                self.assertEqual(decide(owner, 'approved')['status'], 'in_review')
                self.assertEqual(edit(admin, 'in_review', [b], [a])['status'], 'approved')
                self.assertEqual(edit(admin, 'approved', [c], [a])['status'], 'approved')
                reopened = edit(admin, 'approved', [a], [c])
                self.assertEqual(reopened['status'], 'in_review')
                self.assertEqual(len(reopened['decisions']), 2)
                returned = decide(other, 'returned')
                updated = edit(admin, 'returned', [c], [b])
                self.assertEqual(updated['status'], 'returned')
                self.assertEqual(updated['executorIds'], [c])
                self.assertEqual(updated['reviewerIds'], [b])
                self.assertEqual(updated['decisions'], returned['decisions'])
                edit(admin, 'approved', [c], [b], 409)
                self.assertEqual(self.request(path), updated)
            with closing(sqlite3.connect(work/'server/database.sqlite')) as db:
                self.assertEqual(db.execute('SELECT count(*) FROM document_review_timings').fetchone(), (1,))

    def test_upgrade_workbook_schema(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            source = root/'old'
            password = secrets.token_urlsafe(18)
            subprocess.run([GO,'--init',source,'--admin','engineer','--email','engineer@example.test'],
                           input=password.encode(),check=True)
            with closing(sqlite3.connect(source/'server/database.sqlite')) as db:
                expected = db.execute("SELECT name,sql FROM sqlite_master WHERE name LIKE 'workbook_%' ORDER BY name").fetchall()
                db.executescript('DROP TABLE workbook_revisions; DROP TABLE workbook_sources; DROP TABLE workbook_refs; DROP TABLE workbook_signals; UPDATE pilot_workspace SET schema_version=11;')
                identity = db.execute('SELECT id FROM pilot_workspace').fetchone()
            run('backup',root/'snap','--workspace',source)
            run('pilot',root/'snap','--destination',root/'new')
            with closing(sqlite3.connect(root/'new/server/database.sqlite')) as db:
                self.assertEqual(db.execute("SELECT name,sql FROM sqlite_master WHERE name LIKE 'workbook_%' ORDER BY name").fetchall(),expected)
                self.assertEqual(db.execute('SELECT id FROM pilot_workspace WHERE schema_version=12').fetchone(),identity)
                self.assertEqual(db.execute('PRAGMA foreign_key_check').fetchall(),[])
            with serve(root/'new', True) as self.url:
                self.assertEqual(self.request('runtime')['schema'],12)
                self.assertEqual(self.request('auth/login',dict(username='engineer',password=password))['user']['role'],'admin')

    def test_clean_install(self):
        with tempfile.TemporaryDirectory() as tmp:
            work = Path(tmp).resolve()/'Новая база'
            password = secrets.token_urlsafe(18)
            init = [GO, '--init', work, '--admin', 'engineer', '--email', 'engineer@example.test']
            subprocess.run(init, input=password.encode(), check=True)
            self.assertNotEqual(subprocess.run(init, input=b'second-password', capture_output=True).returncode, 0)
            with serve(work, True) as self.url:
                self.assertEqual(self.request('runtime'), dict(backend='go', schema=12, writable=True))
                session = self.request('auth/login', dict(username='engineer',password=password))
                self.token = session['token']
                self.assertEqual(session['user']['role'], 'admin')
                self.assertEqual(self.request('projects'), [])
                self.request('projects',dict(name='Test project',code='TST'),201)
                self.assertEqual(self.request('projects')[0]['code'], 'TST')
                base = 'v2/projects/1/'
                self.assertEqual(self.request(base+'devices')['total'], 0)
                self.request(base+'devices',dict(reference=dict(posDesignation='TT-01',deviceType='Sensor'),kip=dict(note='Demo')))
                self.assertEqual(self.request(base+'devices')['total'], 1)
                for fmt,magic in [('pdf',b'%PDF-'),('docx',b'PK')]:
                    data=self.request(base+'questionnaire?ids=1&format='+fmt,binary=True)
                    self.assertTrue(data.startswith(magic))
                self.request(base+'questionnaire?ids=1,99&format=pdf',status=404)
                self.request(base+'batch',dict(rows=[dict(id=1,revision=1)],reference=dict(systemCode='A')),method='PUT')
                self.request(base+'batch',dict(rows=[dict(id=1,revision=1)],reference=dict(systemCode='B')),409,method='PUT')
                self.assertEqual(self.request(base+'devices/1')['systemCode'],'A')
                self.request('auth/register',dict(username='newbie',email='newbie@example.test',password=password,role='admin'),201)
                self.assertEqual(self.request('auth/login',dict(username='newbie',password=password))['user']['role'],'user')
                self.request('signals',status=403)
            if os.name == 'nt':
                # The launcher stops hidden instances through a local PID-specific marker.
                with subprocess.Popen([GO, '--restored', work, '--edit', '--pdf-worker', pilot.WORKER], stdout=subprocess.PIPE) as process:
                    try:
                        self.assertTrue(process.stdout.readline().startswith(b'READY '))
                        (work / ('stop-' + str(process.pid))).touch()
                        self.assertEqual(process.wait(timeout=6), 0)
                    finally:
                        if process.poll() is None:
                            process.terminate()
            snapshot, restored = work.parent/'backup',work.parent/'restored'
            run('backup',snapshot,'--workspace',work)
            run('restore',snapshot,'--destination',restored)
            with serve(restored, True) as self.url:
                self.token=self.request('auth/login', dict(username='engineer',password=password))['token']
                body = b''.join(
                    b'--runtime-test\r\nContent-Disposition: form-data; name="'+key+b'"'+suffix+b'\r\n\r\n'+value+b'\r\n'
                    for key,value,suffix in [(b'name',b'Restored',b''),(b'projectId',b'1',b''),
                                             (b'file',b'first attachment',b'; filename="first.txt"')])
                req = urllib.request.Request(self.url+'/api/documents',data=body+b'--runtime-test--\r\n',
                    headers={'Authorization':'Bearer '+self.token, 'Content-Type':'multipart/form-data; boundary=runtime-test'})
                with urllib.request.urlopen(req,timeout=10) as res:
                    self.assertEqual(res.status,201)
            with serve(restored) as self.url:
                self.assertFalse(self.request('runtime')['writable'])
                self.token=self.request('auth/login', dict(username='engineer',password=password))['token']
                self.assertEqual(self.request('v2/projects/1/devices')['total'],1)
                self.request('projects',dict(name='Other',code='OTHER'),403)
                self.assertEqual(self.request('documents/1/versions/1/download',binary=True),b'first attachment')
            bootstrap = [GO, '--first-admin', restored, '--admin', 'firstadmin', '--email', 'firstadmin@example.test']
            self.assertNotEqual(subprocess.run(bootstrap,input=password.encode(),capture_output=True).returncode,0)
            with closing(sqlite3.connect(restored/'server/database.sqlite')) as db:
                db.execute("UPDATE users SET role='user'")
                db.commit()
            subprocess.run(bootstrap,input=password.encode(),check=True)
            with serve(restored) as self.url:
                self.assertEqual(self.request('auth/login',dict(username='firstadmin',password=password))['user']['role'],'admin')
                self.assertEqual(self.request('auth/login',dict(username='engineer',password=password))['user']['role'],'user')


if __name__ == '__main__':
    unittest.main()
