#!/usr/bin/env python3
"""Verified SQLite/files snapshot and non-overwriting restore; Python stdlib only.

Stop writers before taking a release snapshot. SQLite's backup API includes WAL;
file hashes and referenced document paths are checked before declaring success.
"""
import argparse
import hashlib
import json
import shutil
import sqlite3
import subprocess
import sys
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path


def sha256(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def quote(name):
    return '"' + name.replace('"', '""') + '"'


def connect_readonly(path):
    return sqlite3.connect(path.resolve().as_uri() + '?mode=ro', uri=True)


def database_inventory(path):
    with closing(connect_readonly(path)) as db:
        integrity = [row[0] for row in db.execute('PRAGMA integrity_check')]
        if integrity != ['ok']:
            raise ValueError(f'SQLite integrity check failed: {integrity}')
        names = [row[0] for row in db.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")]
        tables = {}
        for name in names:
            rows = db.execute(f'SELECT * FROM {quote(name)} ORDER BY rowid').fetchall()
            payload = json.dumps(rows, ensure_ascii=False, default=lambda value: value.hex(), separators=(',', ':'))
            tables[name] = {'count': len(rows), 'sha256': hashlib.sha256(payload.encode()).hexdigest()}
        documents = []
        if 'document_versions' in names:
            documents = [{'id': row[0], 'path': row[1]} for row in db.execute(
                'SELECT id, storage_path FROM document_versions ORDER BY id')]
        inventory = {'integrity': integrity, 'foreignKeyViolations': list(db.execute('PRAGMA foreign_key_check')),
                     'tables': tables, 'documentVersions': documents}
        if 'project_revision_files' in names:
            inventory['revisionFiles'] = [
                {'revisionId': revision_id, 'versionId': version_id, 'path': stored_path, 'size': size, 'sha256': digest}
                for revision_id, version_id, stored_path, size, digest in db.execute(
                    'SELECT revision_id, version_id, storage_path, file_size, sha256 FROM project_revision_files ORDER BY revision_id,version_id')]
        return inventory


def safe_file(root, relative):
    candidate = root / relative
    if Path(relative).is_absolute() or not candidate.resolve().is_relative_to(root.resolve()):
        raise ValueError(f'Path outside snapshot: {relative}')
    if candidate.is_symlink():
        raise ValueError(f'Symlink is not supported: {relative}')
    return candidate


def write_json(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


def copy_checked(source, destination):
    if source.is_symlink():
        raise ValueError(f'Symlink is not supported: {source}')
    original_hash = sha256(source)
    destination.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(source, destination)
    if sha256(destination) != original_hash or sha256(source) != original_hash:
        raise ValueError(f'File changed during backup: {source}; stop writers and retry')
    return {'sha256': original_hash, 'size': destination.stat().st_size}


def verify(snapshot):
    manifest = json.loads((snapshot / 'manifest.json').read_text(encoding='utf-8'))
    if manifest.get('formatVersion') != 1:
        raise ValueError('Unsupported snapshot format')
    for relative, expected in manifest['files'].items():
        file = safe_file(snapshot, relative)
        if not file.is_file() or sha256(file) != expected['sha256'] or file.stat().st_size != expected['size']:
            raise ValueError(f'Checksum mismatch or missing file: {relative}')
    database = safe_file(snapshot, manifest['databasePath'])
    if database_inventory(database) != manifest['database']:
        raise ValueError('Database control inventory does not match')
    for document in manifest['database']['documentVersions']:
        relative = 'server/' + document['path']
        if relative not in manifest['files']:
            raise ValueError(f'Document version {document["id"]} is missing: {relative}')
        safe_file(snapshot, relative)
    for file in manifest['database'].get('revisionFiles', []):
        relative = 'server/' + file['path']
        expected = {'size': file['size'], 'sha256': file['sha256']}
        if manifest['files'].get(relative) != expected:
            raise ValueError(f'Revision file {file["versionId"]} is missing or differs from the issued copy')
    return manifest


def backup(workspace, destination):
    workspace = workspace.resolve()
    destination = destination.resolve()
    if destination.is_relative_to(workspace):
        raise ValueError('Place backup outside the workspace')
    source_db = workspace / 'server/database.sqlite'
    if not source_db.is_file():
        raise ValueError(f'Missing source database: {source_db}')
    destination.mkdir(parents=True, exist_ok=False)
    try:
        target_db = destination / 'server/database.sqlite'
        target_db.parent.mkdir(parents=True)
        with closing(connect_readonly(source_db)) as source, closing(sqlite3.connect(target_db)) as target:
            source.backup(target)
        inventory = database_inventory(target_db)
        manifest = {'formatVersion': 1, 'createdAt': datetime.now(timezone.utc).isoformat(),
                    'workspace': str(workspace), 'databasePath': 'server/database.sqlite',
                    'database': inventory, 'files': {}}
        manifest['files']['server/database.sqlite'] = {'sha256': sha256(target_db), 'size': target_db.stat().st_size}
        upload_root = workspace / 'server/uploads'
        if upload_root.exists():
            for file in sorted(upload_root.rglob('*')):
                if file.is_symlink():
                    raise ValueError(f'Symlink is not supported: {file}')
                if file.is_file():
                    relative = file.relative_to(workspace).as_posix()
                    manifest['files'][relative] = copy_checked(file, destination / relative)
        baseline = destination / 'baseline'
        baseline.mkdir()
        for name, command in {
            'status.txt': ['git', 'status', '--short'],
            'changes.patch': ['git', 'diff', '--binary', 'HEAD'],
            'head.txt': ['git', 'rev-parse', 'HEAD'],
        }.items():
            data = subprocess.check_output(command, cwd=workspace)
            (baseline / name).write_bytes(data)
        untracked = subprocess.check_output(['git', 'ls-files', '--others', '--exclude-standard', '-z'], cwd=workspace)
        for relative in untracked.decode().split('\0'):
            if relative:
                source = safe_file(workspace, relative)
                copy_checked(source, baseline / 'untracked' / relative)
        for file in sorted(baseline.rglob('*')):
            if file.is_file():
                manifest['files'][file.relative_to(destination).as_posix()] = {'sha256': sha256(file), 'size': file.stat().st_size}
        # Detect DB writes during the file copy; never certify a mixed snapshot.
        if database_inventory(source_db) != inventory:
            raise ValueError('Database changed during backup; stop writers and retry')
        write_json(destination / 'manifest.json', manifest)
        verify(destination)
        return manifest
    except Exception:
        # Keep partial data for diagnosis, but it is not a certified backup.
        (destination / 'INCOMPLETE').write_text('Backup failed. Do not restore.\n', encoding='utf-8')
        raise


def restore(snapshot, destination):
    manifest = verify(snapshot)
    if (snapshot / 'INCOMPLETE').exists():
        raise ValueError('Snapshot is incomplete')
    destination.mkdir(parents=True, exist_ok=False)
    for relative in manifest['files']:
        if relative.startswith('server/'):
            copy_checked(safe_file(snapshot, relative), safe_file(destination, relative))
    if database_inventory(destination / manifest['databasePath']) != manifest['database']:
        raise ValueError('Restored database does not match snapshot')
    # Also verify all restored uploads, even when no document row refers to them.
    for relative, expected in manifest['files'].items():
        if relative.startswith('server/') and sha256(destination / relative) != expected['sha256']:
            raise ValueError(f'Restored file mismatch: {relative}')
    write_json(destination / 'restore-verification.json', {
        'snapshot': str(snapshot.resolve()), 'verifiedAt': datetime.now(timezone.utc).isoformat(),
        'database': manifest['database'], 'verifiedFiles': sum(p.startswith('server/') for p in manifest['files'])})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('operation', choices=['backup', 'verify', 'restore'])
    parser.add_argument('path', type=Path, help='Backup destination, or existing snapshot for verify/restore')
    parser.add_argument('--workspace', type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument('--destination', type=Path, help='New, non-existing restore directory')
    args = parser.parse_args()
    if args.operation == 'backup':
        result = backup(args.workspace, args.path)
        print(json.dumps({'snapshot': str(args.path.resolve()), 'tables': result['database']['tables']}, ensure_ascii=False))
    elif args.operation == 'verify':
        if (args.path / 'INCOMPLETE').exists():
            raise ValueError('Snapshot is incomplete')
        verify(args.path)
        print('Snapshot verified')
    else:
        if not args.destination:
            parser.error('--destination is required for restore')
        restore(args.path, args.destination)
        print(f'Restore verified: {args.destination.resolve()}')


if __name__ == '__main__':
    try:
        main()
    except (ValueError, OSError, sqlite3.Error, subprocess.CalledProcessError) as error:
        print(f'ERROR: {error}', file=sys.stderr)
        sys.exit(1)
