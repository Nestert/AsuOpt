"""Go 012 end-to-end test. All changes go to a disposable restored copy."""
from contextlib import closing
from pathlib import Path
import io
import json
import os
import sqlite3
import sys
import unittest
import zipfile

import pilot
sys.path.insert(0, str(pilot.ROOT / 'scripts'))
import seed_demo


class Water(unittest.TestCase):
    setUp = pilot.Pilot.setUp
    request = pilot.Pilot.request
    login = pilot.Pilot.login
    prepare = pilot.Pilot.prepare

    def water(self):
        seed_demo.seed(self.source)
        self.prepare()
        with closing(sqlite3.connect(self.dest/'server/database.sqlite')) as db:
            self.assertEqual(db.execute('PRAGMA foreign_key_check').fetchall(), [])
            self.assertEqual(db.execute('SELECT schema_version, unresolved FROM pilot_workspace').fetchone(), (12, 0))
            pid = db.execute("SELECT id FROM projects WHERE code='DEMO-WATER'").fetchone()[0]
            # Fixture simulates a prior sign-off; the live approval flow is covered by pilot.py.
            db.execute("""INSERT INTO document_reviews
                SELECT id,'A',NULL,'[19]','[1]','[]','approved',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP
                FROM document_versions""")
            db.commit()
        return f'v2/projects/{pid}/'

    def test_workflow(self):
        base = self.water()
        with pilot.serve(self.dest, True) as url:
            self.login(url)
            def get(path, *args, **kw):
                return self.request(base+path, *args, **kw)
            neighbor = self.request('v2/projects/1/devices/1')
            registry = get('devices?limit=200')
            self.assertEqual(registry['total'], 120)
            self.assertEqual([registry['totals'][k] for k in ('AI','AO','DI','DO')], [80,20,60,20])
            self.assertEqual(get('loops')['total'], 180)
            self.assertEqual(get('quality')['withoutNorm'],120)
            self.assertEqual(len(get('lines')['lines']), 20)
            query = 'lines?system=IN&base=IN-01'
            self.assertEqual(get(query)['compared'], 4)
            self.assertEqual(get(query)['items'], [])
            matches, differences = [], []
            for doc in get('catalog')['documents']:
                path = 'pdf-audit/'+str(doc['versionId'])
                report = get(path)
                body = {'token':report['token'],'links':[
                    {'page':r['page'],'referenceId':r['referenceId']}
                    for r in report['rows'] if r['selectable']]}
                if not report['current']:
                    differences.extend(r['tag'] for r in report['rows'] if r['status']=='different')
                    self.assertEqual(body['links'], [])
                    continue
                matches.extend(r['tag'] for r in report['rows'] if r['status']=='match')
                self.assertEqual(get(path+'/confirm',body)['added'],30)
                get(path+'/confirm',body,409)
            self.assertEqual(len(set(matches)),120)
            self.assertEqual(differences,['IN-01-PT'])
            self.assertEqual(get('quality')['items'],[])
            pt = next(r for r in registry['items'] if r['posDesignation']=='IN-02-PT')
            rule = dict(kind=pt['deviceType'],AI=1,AO=0,DI=0,DO=0,token=get('requirements')['token'])
            get('requirements',rule,method='PUT')
            get('requirements',rule,409,'PUT')
            self.assertEqual(get('quality')['withoutNorm'],100)
            self.assertEqual(self.request('v2/projects/1/requirements')['items'],[])
            get('issues',dict(token=get('quality')['token'],comment='Водоподготовка'))
            archive = get('issues/1',binary=True)
            self.assertEqual(get('impact?base=1')['items'],[])
            path = 'devices/'+str(pt['id'])
            current = get(path)
            get(path,dict(revision=current['revision'],assignments=[]),method='PUT')
            self.assertTrue(any('Недостаточно сигналов AI' in p['message'] for p in get('quality')['items']))
            self.assertTrue(any(p['field']=='AI' for p in get(query)['items']))
            self.assertTrue(any(p['current'] and p['page']==1 for p in get('impact?base=1')['items']))
            signal = current['assignments'][0]['signalId']
            get(path,dict(revision=get(path)['revision'],assignments=[dict(signalId=signal,count=1)]),method='PUT')
            values=dict(nature='physical',plc='CPU',cabinet='A',station='ET',module='SM',slot='01',
                        channel='0',address='%IW4',variable='PT_2',dataType='INT',cable='K1',core='1',terminal='XT1:1')
            key=dict(referenceId=pt['id'],signalId=signal,ordinal=1)
            get('loops',dict(**key,revision=get(path)['revision'],values=values),method='PUT')
            exchange='exchange?plc=CPU&family=1500'
            preview=get(exchange)
            self.assertEqual(preview['count'],1)
            for fmt in ['tia','eplan']:
                data=get(exchange+'&format='+fmt+'&token='+preview['token'],binary=True)
                with zipfile.ZipFile(io.BytesIO(data)) as z:
                    self.assertIsNone(z.testzip())
                    self.assertIn(b'PT_2',z.read('xl/worksheets/sheet1.xml'))
                if os.getenv('ASUOPT_EXCHANGE_TEST_DIR'):
                    with (Path(os.environ['ASUOPT_EXCHANGE_TEST_DIR'])/(fmt+'.xlsx')).open('xb') as f:
                        f.write(data)
            changed = dict(**key,revision=get(path)['revision'],values={'address':'%IW6'})
            get('loops',changed,method='PUT')
            get(exchange+'&format=tia&token='+preview['token'],status=409)
            copy=get('copy',dict(code='WATER-COPY',name='Копия водоподготовки'))
            other=f"v2/projects/{copy['id']}/"
            self.assertEqual(self.request(other+'loops?state=placed')['total'],1)
            self.assertEqual(self.request(other+'requirements')['items'],get('requirements')['items'])
            self.assertEqual(self.request('v2/projects/1/devices/1'),neighbor)
            self.assertEqual(archive,get('issues/1',binary=True))
            self.assertEqual(get('quality')['items'],[])
            get('issues',dict(token=get('quality')['token'],comment='Канал'))
            with zipfile.ZipFile(io.BytesIO(get('issues/2',binary=True))) as z:
                self.assertIn('07_Контуры.xlsx',z.namelist())
            self.assertTrue(any('Экземпляр' in p['field'] for p in get('issues/2/compare?base=1')['items']))
        with pilot.serve(self.dest) as url:
            self.login(url)
            get('requirements',rule,403,'PUT')
            self.assertEqual(archive,get('issues/1',binary=True))

    def test_ambiguous_legacy_assignment(self):
        with closing(sqlite3.connect(self.source/'server/database.sqlite')) as db:
            for n in (12,13):
                db.execute("""INSERT INTO devices(systemCode,equipmentCode,lineNumber,cabinetName,id,deviceDesignation,
                    deviceType,project_id,createdAt,updatedAt) VALUES('','','','',?,'КИП-00001','AI',1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)""",(n,))
            db.execute("""INSERT INTO device_signals(project_id,deviceId,signalId,count,createdAt,updatedAt)
                VALUES(1,12,1,1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)""")
            db.commit()
        self.prepare()
        with pilot.serve(self.dest) as url:
            self.login(url)
            self.assertEqual(self.request('pilot')['unresolved'],1)
            self.assertEqual(self.request('v2/projects/1/devices/1')['assignments'],[])
        audit=json.loads((self.dest/'pilot-unresolved.json').read_text())
        self.assertEqual(audit[0]['reason'],'ambiguous_device')

    def test_upgrade(self):
        self.prepare()
        with closing(sqlite3.connect(self.dest/'server/database.sqlite')) as db:
            db.executescript('DROP TABLE workbook_revisions; DROP TABLE workbook_sources; DROP TABLE workbook_refs; DROP TABLE workbook_signals; DROP TABLE signal_loops; UPDATE pilot_workspace SET schema_version=10;')
        snap=self.root/'snapshot010'
        upgraded=self.root/'restored012'
        pilot.run('backup',snap,'--workspace',self.dest)
        pilot.run('pilot',snap,'--destination',upgraded)
        self.assertEqual(json.loads((upgraded/'pilot.json').read_text())['schema'],12)
        with pilot.serve(upgraded) as url:
            self.login(url)
            self.assertEqual(self.request('v2/projects/1/loops')['total'],0)


if __name__=='__main__':
    unittest.main()
