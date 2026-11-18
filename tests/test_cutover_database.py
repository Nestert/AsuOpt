import json
from contextlib import closing
from pathlib import Path
import shutil
import sqlite3
import sys
import tempfile
import unittest
from unittest.mock import patch

SCRIPTS = Path(__file__).resolve().parents[1] / 'scripts'
sys.path.insert(0, str(SCRIPTS))
import backup_workspace as backup
import cutover_database as cutover


class DatabaseCutoverTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name)
        self.workspace = self.root / 'workspace'
        self.snapshot = self.root / 'snapshot'
        self.rehearsal = self.root / 'rehearsal'
        self.receipt = self.root / 'receipt.json'
        for root in [self.workspace, self.snapshot, self.rehearsal]:
            (root / 'server/uploads').mkdir(parents=True)
        self.target = self.workspace / 'server/database.sqlite'
        with closing(sqlite3.connect(self.target, isolation_level=None)) as db:
            db.executescript('''
            CREATE TABLE device_references(id INTEGER PRIMARY KEY, dataCategory TEXT, posDesignation TEXT);
            INSERT INTO device_references VALUES(1917,'kip','0001-Давление');
            CREATE TABLE device_signals(id INTEGER PRIMARY KEY, deviceReferenceId INTEGER, count INTEGER);
            INSERT INTO device_signals VALUES(1635,1917,0);
            CREATE TABLE document_versions(id INTEGER PRIMARY KEY, storage_path TEXT);
            INSERT INTO document_versions VALUES(1,'uploads/чертёж.pdf');
            ''')
        upload = self.workspace / 'server/uploads/чертёж.pdf'
        upload.write_bytes(b'original PDF bytes')
        for root in [self.snapshot, self.rehearsal]:
            shutil.copy2(self.target, root / 'server/database.sqlite')
            shutil.copy2(upload, root / 'server/uploads/чертёж.pdf')
        manifest = {'formatVersion': 1, 'databasePath': 'server/database.sqlite',
                    'database': backup.database_inventory(self.target), 'files': {}}
        for relative in ['server/database.sqlite', 'server/uploads/чертёж.pdf']:
            file = self.snapshot / relative
            manifest['files'][relative] = {'sha256': backup.sha256(file), 'size': file.stat().st_size}
        (self.snapshot / 'manifest.json').write_text(json.dumps(manifest))
        self.candidate = self.rehearsal / 'server/database.sqlite'
        with closing(sqlite3.connect(self.candidate, isolation_level=None)) as db:
            db.execute('ALTER TABLE device_references ADD COLUMN systemCode TEXT')
            db.execute('CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY)')
            db.executemany('INSERT INTO schema_migrations VALUES(?)', [(i,) for i in range(6, 26)])
        self.original_hash = backup.sha256(self.target)

    def tearDown(self):
        self.temporary.cleanup()

    def install(self):
        return cutover.install(self.snapshot, self.rehearsal, self.workspace, self.receipt)

    def test_install_preserves_ids_values_files_and_external_rollback_snapshot(self):
        report = self.install()
        self.assertEqual(report['status'], 'installed')
        self.assertEqual(backup.sha256(self.target), backup.sha256(self.candidate))
        self.assertEqual(backup.sha256(self.snapshot / 'server/database.sqlite'), self.original_hash)
        self.assertEqual((self.workspace / 'server/uploads/чертёж.pdf').read_bytes(), b'original PDF bytes')
        self.assertEqual(report['preservation']['canonicalAssignments'], 1)
        self.assertEqual(json.loads(self.receipt.read_text())['status'], 'installed')
        with self.assertRaisesRegex(ValueError, 'Receipt'):
            self.install()

    def test_changed_original_rows_block_replacement(self):
        with closing(sqlite3.connect(self.target, isolation_level=None)) as db:
            db.execute('UPDATE device_signals SET count=2')
        changed_hash = backup.sha256(self.target)
        with self.assertRaisesRegex(ValueError, 'Working data changed'):
            self.install()
        self.assertEqual(backup.sha256(self.target), changed_hash)
        self.assertFalse(self.receipt.exists())

    def test_changed_candidate_rows_or_uploads_block_replacement(self):
        (self.rehearsal / 'server/uploads/чертёж.pdf').write_bytes(b'changed')
        with self.assertRaisesRegex(ValueError, 'Upload changed'):
            self.install()
        self.assertEqual(backup.sha256(self.target), self.original_hash)

    def test_open_database_handle_blocks_replacement(self):
        with self.target.open('rb'):
            with self.assertRaisesRegex(ValueError, 'open handles'):
                self.install()
        self.assertEqual(backup.sha256(self.target), self.original_hash)

    def test_replace_failure_leaves_original_and_records_failure(self):
        with patch.object(cutover.os, 'replace', side_effect=OSError('Injected disk error')):
            with self.assertRaisesRegex(OSError, 'Injected disk error'):
                self.install()
        self.assertEqual(backup.sha256(self.target), self.original_hash)
        report = json.loads(self.receipt.read_text())
        self.assertEqual(report['status'], 'failed')
        self.assertFalse(report['replaced'])
        self.assertEqual(list(self.target.parent.glob('.database-cutover-*')), [])

    def test_remaining_journal_or_incomplete_migration_blocks_replacement(self):
        journal = Path(str(self.target) + '-wal')
        journal.touch()
        with self.assertRaisesRegex(ValueError, 'journals remain'):
            self.install()
        journal.unlink()
        with closing(sqlite3.connect(self.candidate, isolation_level=None)) as db:
            db.execute('DELETE FROM schema_migrations WHERE version=12')
        with self.assertRaisesRegex(ValueError, 'complete 006-025'):
            self.install()
        self.assertEqual(backup.sha256(self.target), self.original_hash)

    def test_previous_complete_chain_blocks_replacement(self):
        with closing(sqlite3.connect(self.candidate, isolation_level=None)) as db:
            db.execute('DELETE FROM schema_migrations WHERE version>18')
        with self.assertRaisesRegex(ValueError, 'complete 006-025'):
            self.install()
        self.assertEqual(backup.sha256(self.target), self.original_hash)


if __name__ == '__main__':
    unittest.main()
