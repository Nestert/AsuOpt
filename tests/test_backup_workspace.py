import hashlib
import importlib.util
import json
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location('backup_workspace', Path(__file__).resolve().parents[1] / 'scripts/backup_workspace.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class WorkspaceBackupTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name)
        self.workspace = self.root / 'workspace'
        self.workspace.mkdir()
        self.snapshot = self.root / 'snapshot'
        subprocess.run(['git', 'init', '-q', str(self.workspace)], check=True)
        subprocess.run(['git', '-C', str(self.workspace), 'config', 'user.name', 'Test'], check=True)
        subprocess.run(['git', '-C', str(self.workspace), 'config', 'user.email', 'test@example.test'], check=True)
        (self.workspace / '.gitignore').write_text('server/\n')
        (self.workspace / 'source.txt').write_text('original\n')
        subprocess.run(['git', '-C', str(self.workspace), 'add', '.'], check=True)
        subprocess.run(['git', '-C', str(self.workspace), 'commit', '-qm', 'initial'], check=True)
        (self.workspace / 'source.txt').write_text('pending change\n')
        (self.workspace / 'untracked.txt').write_text('uncommitted\n')
        upload = self.workspace / 'server/uploads/documents/5/чертёж.pdf'
        upload.parent.mkdir(parents=True)
        upload.write_bytes(b'engineering document bytes')
        self.connection = sqlite3.connect(self.workspace / 'server/database.sqlite')
        self.connection.execute('PRAGMA journal_mode=WAL')
        self.connection.execute('CREATE TABLE document_versions(id INTEGER PRIMARY KEY, storage_path TEXT)')
        self.connection.execute("INSERT INTO document_versions VALUES(7,'uploads/documents/5/чертёж.pdf')")
        self.connection.commit()

    def tearDown(self):
        self.connection.close()
        self.temporary.cleanup()

    def test_backup_includes_wal_uncommitted_source_changes_and_cyrillic_files(self):
        manifest = module.backup(self.workspace, self.snapshot)
        self.assertEqual(manifest['database']['tables']['document_versions']['count'], 1)
        self.assertEqual(module.verify(self.snapshot), manifest)
        self.assertIn('pending change', (self.snapshot / 'baseline/changes.patch').read_text())
        self.assertEqual((self.snapshot / 'baseline/untracked/untracked.txt').read_text(), 'uncommitted\n')
        restored = self.root / 'restored'
        module.restore(self.snapshot, restored)
        self.assertEqual(module.database_inventory(restored / 'server/database.sqlite'), manifest['database'])
        self.assertEqual((restored / 'server/uploads/documents/5/чертёж.pdf').read_bytes(), b'engineering document bytes')
        self.assertTrue((restored / 'restore-verification.json').is_file())
        with self.assertRaises(FileExistsError):
            module.restore(self.snapshot, restored)

    def test_corrupted_file_prevents_restore_before_destination_is_created(self):
        module.backup(self.workspace, self.snapshot)
        (self.snapshot / 'server/uploads/documents/5/чертёж.pdf').write_bytes(b'corrupted')
        restored = self.root / 'restore-corrupt'
        with self.assertRaisesRegex(ValueError, 'Checksum mismatch'):
            module.restore(self.snapshot, restored)
        self.assertFalse(restored.exists())

    def test_missing_document_makes_backup_incomplete(self):
        (self.workspace / 'server/uploads/documents/5/чертёж.pdf').unlink()
        with self.assertRaisesRegex(ValueError, 'missing'):
            module.backup(self.workspace, self.snapshot)
        self.assertTrue((self.snapshot / 'INCOMPLETE').exists())
        with self.assertRaises(ValueError):
            module.restore(self.snapshot, self.root / 'restore-missing')

    def test_revision_file_must_exist_and_match_its_frozen_digest(self):
        data = b'released file'
        relative = 'uploads/revision-files/synthetic/7'
        self.connection.execute('CREATE TABLE project_revision_files(revision_id TEXT, version_id INTEGER, storage_path TEXT, file_size INTEGER, sha256 TEXT)')
        self.connection.execute('INSERT INTO project_revision_files VALUES(?,?,?,?,?)',
                                ('synthetic', 7, relative, len(data), hashlib.sha256(data).hexdigest()))
        self.connection.commit()
        file = self.workspace / 'server' / relative
        file.parent.mkdir(parents=True)
        with self.assertRaisesRegex(ValueError, 'Revision file'):
            module.backup(self.workspace, self.root / 'missing-release')
        file.write_bytes(data)
        module.backup(self.workspace, self.snapshot)
        destination = self.root / 'restored-release'
        module.restore(self.snapshot, destination)
        self.assertEqual((destination / 'server' / relative).read_bytes(), data)
        file.write_bytes(b'alt copy data')
        with self.assertRaisesRegex(ValueError, 'Revision file'):
            module.backup(self.workspace, self.root / 'changed-release')

    def test_path_traversal_is_rejected(self):
        self.connection.execute("UPDATE document_versions SET storage_path='../../outside.pdf'")
        self.connection.commit()
        with self.assertRaises(ValueError):
            module.backup(self.workspace, self.snapshot)
        with self.assertRaisesRegex(ValueError, 'outside'):
            module.safe_file(self.snapshot, '../outside.pdf')

    def test_existing_snapshot_and_in_workspace_destination_are_rejected(self):
        with self.assertRaises(ValueError):
            module.backup(self.workspace, self.workspace / 'backup')
        module.backup(self.workspace, self.snapshot)
        with self.assertRaises(FileExistsError):
            module.backup(self.workspace, self.snapshot)

    def test_operations_report_tracks_verified_backup_and_restore_without_paths(self):
        module.backup(self.workspace, self.snapshot)
        restored = self.root / 'restored'
        module.restore(self.snapshot, restored)
        output = self.root / 'ops-status.json'
        script = Path(__file__).resolve().parents[1] / 'scripts/report_backup_status.py'
        command = [sys.executable, str(script), str(self.snapshot), '--output', str(output)]
        subprocess.run([*command, '--restored', str(restored)], check=True, capture_output=True)
        original = json.loads(output.read_text())
        self.assertEqual(original['snapshot']['status'], 'verified')
        self.assertEqual(original['restore']['status'], 'verified')
        self.assertEqual(original['snapshot']['id'], original['restore']['snapshotId'])
        self.assertNotIn(str(self.root), output.read_text())
        subprocess.run(command, check=True, capture_output=True)
        self.assertEqual(json.loads(output.read_text())['restore'], original['restore'])

        target = restored / 'server/uploads/documents/5/чертёж.pdf'
        target.write_bytes(b'restore changed')
        failed = subprocess.run([*command, '--restored', str(restored)], capture_output=True)
        self.assertNotEqual(failed.returncode, 0)
        record = json.loads(output.read_text())
        self.assertEqual(record['snapshot']['status'], 'verified')
        self.assertEqual(record['restore']['status'], 'failed')

    def test_operations_report_refuses_overwrite_and_captures_backup_failure(self):
        module.backup(self.workspace, self.snapshot)
        output = self.root / 'operator-file.txt'
        output.write_text('operator content')
        script = Path(__file__).resolve().parents[1] / 'scripts/report_backup_status.py'
        argv = [sys.executable, str(script), str(self.snapshot), '--output', str(output)]
        self.assertNotEqual(subprocess.run(argv, capture_output=True).returncode, 0)
        self.assertEqual(output.read_text(), 'operator content')
        output = self.root / 'ops-failed.json'
        (self.snapshot / 'server/uploads/documents/5/чертёж.pdf').write_bytes(b'bad')
        outcome = subprocess.run([*argv[:-1], str(output)], capture_output=True)
        self.assertNotEqual(outcome.returncode, 0)
        self.assertEqual(json.loads(output.read_text())['snapshot']['status'], 'failed')


if __name__ == '__main__':
    unittest.main()
