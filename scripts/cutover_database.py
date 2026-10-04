#!/usr/bin/env python3
"""Atomically install an offline migrated copy after certified preservation checks.

Stop application processes first. lsof must be available (macOS/Linux).
No uploads are copied or removed. Keep the certified snapshot for rollback.
"""
import argparse
from contextlib import closing
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import tempfile

from backup_workspace import database_inventory, sha256, verify
from verify_migration import verify_migration


def no_open_handles(files):
    executable = shutil.which('lsof')
    if not executable:
        raise ValueError('lsof is required to verify that writers are stopped')
    existing = [str(file) for file in files if file.exists()]
    result = subprocess.run([executable, '-t', '--', *existing], capture_output=True, text=True)
    if result.returncode not in (0, 1):
        raise ValueError('Unable to check database file handles')
    if result.stdout.strip():
        raise ValueError('Database has open handles; stop processes before cutover')


def fsync_directory(directory):
    descriptor = os.open(directory, os.O_RDONLY)
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


def install(snapshot, rehearsal, workspace, receipt):
    snapshot, rehearsal, workspace = [path.resolve() for path in (snapshot, rehearsal, workspace)]
    receipt = receipt.absolute()
    if receipt.exists() or not receipt.parent.is_dir():
        raise ValueError('Receipt must be a new file in an existing directory')
    manifest = verify(snapshot)
    if (snapshot / 'INCOMPLETE').exists():
        raise ValueError('Snapshot is incomplete')
    target = workspace / manifest['databasePath']
    candidate = rehearsal / manifest['databasePath']
    if target.is_symlink() or candidate.is_symlink() or snapshot.is_relative_to(workspace):
        raise ValueError('Use regular database files and an external snapshot')
    if not target.is_file() or not candidate.is_file() or target.samefile(candidate):
        raise ValueError('Working database and migrated copy must be distinct existing files')
    preserved = verify_migration(snapshot, rehearsal)
    if database_inventory(target) != manifest['database']:
        raise ValueError('Working data changed since snapshot; take a new snapshot and rehearse again')
    for relative, expected in manifest['files'].items():
        if relative.startswith('server/uploads/') and sha256(workspace / relative) != expected['sha256']:
            raise ValueError(f'Working upload changed since snapshot: {relative}')
    for database in (target, candidate):
        sidecars = [Path(str(database) + suffix) for suffix in ('-wal', '-shm', '-journal')]
        no_open_handles([database, *sidecars])
        if any(file.exists() for file in sidecars):
            raise ValueError('Database journals remain; stop writers and complete recovery first')
    with closing(sqlite3.connect(candidate.as_uri() + '?mode=ro', uri=True)) as connection:
        versions = [row[0] for row in connection.execute('SELECT version FROM schema_migrations ORDER BY version')]
        if versions != list(range(6, 16)):
            raise ValueError('The migrated copy must have the complete 006-015 schema')
    initial = {'source': sha256(target), 'candidate': sha256(candidate)}
    staged = None
    replaced = False
    result = {'status': 'prepared', 'workspace': str(workspace), 'snapshot': str(snapshot),
              'rehearsal': str(rehearsal), 'originalSha256': initial['source'],
              'migratedSha256': initial['candidate'], 'preservation': preserved}
    # Reserve the receipt before changing data; a missing receipt never means success.
    with receipt.open('x', encoding='utf-8') as output:
        json.dump(result, output, ensure_ascii=False, indent=2)
        output.flush()
        os.fsync(output.fileno())
    try:
        descriptor, name = tempfile.mkstemp(prefix='.database-cutover-', suffix='.sqlite', dir=target.parent)
        os.close(descriptor)
        staged = Path(name)
        shutil.copy2(candidate, staged)
        os.chmod(staged, target.stat().st_mode & 0o777)
        with staged.open('rb') as file:
            os.fsync(file.fileno())
        if sha256(staged) != initial['candidate'] or sha256(candidate) != initial['candidate'] or sha256(target) != initial['source']:
            raise ValueError('Database changed during cutover preparation')
        no_open_handles([target, candidate])
        # Lock the old inode across the final verification and atomic replacement.
        with closing(sqlite3.connect(target, timeout=0)) as connection:
            connection.execute('BEGIN EXCLUSIVE')
            if sha256(target) != initial['source']:
                raise ValueError('Working database changed before replacement')
            os.replace(staged, target)
            replaced = True
            fsync_directory(target.parent)
            connection.rollback()
        if sha256(target) != initial['candidate']:
            raise ValueError('Installed file checksum mismatch')
        result.update(status='installed', finishedAt=datetime.now(timezone.utc).isoformat(),
                      installedSha256=sha256(target), rollbackDatabase=str(snapshot / manifest['databasePath']))
    except Exception as error:
        result.update(status='failed', error=str(error), replaced=replaced)
        # Preserve both sources. Do not overwrite a possibly changed file automatically.
        raise
    finally:
        if staged and staged.exists():
            staged.unlink()
        with receipt.open('w', encoding='utf-8') as output:
            json.dump(result, output, ensure_ascii=False, indent=2)
            output.write('\n')
            output.flush()
            os.fsync(output.fileno())
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('snapshot', type=Path)
    parser.add_argument('rehearsal', type=Path)
    parser.add_argument('--workspace', type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument('--receipt', type=Path, required=True)
    args = parser.parse_args()
    result = install(args.snapshot, args.rehearsal, args.workspace, args.receipt)
    print(json.dumps({'status': result['status'], 'receipt': str(args.receipt.absolute()),
                      'preservation': result['preservation']}, ensure_ascii=False))


if __name__ == '__main__':
    main()
