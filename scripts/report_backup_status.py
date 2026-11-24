#!/usr/bin/env python3
"""Write a portable status report by verifying a backup and an optional restore."""

import argparse
import json
import os
import re
import sqlite3
import tempfile
from datetime import datetime, timezone
from pathlib import Path

from backup_workspace import safe_file, sha256, verify

REPORT_KIND = 'asuopt-backup-status'
VERIFICATION_ERRORS = (OSError, ValueError, KeyError, TypeError, sqlite3.Error)


def now():
    return datetime.now(timezone.utc).isoformat()


def timestamp(value):
    parsed = datetime.fromisoformat(value)
    if parsed.tzinfo is None:
        raise ValueError('Expected timezone in timestamp')
    return parsed.astimezone(timezone.utc).isoformat()


def snapshot_status(snapshot):
    try:
        if (snapshot / 'INCOMPLETE').exists():
            raise ValueError('Incomplete snapshot')
        manifest = verify(snapshot)
        status = {
            'status': 'verified',
            'id': sha256(safe_file(snapshot, 'manifest.json')),
            'createdAt': timestamp(manifest['createdAt']),
            'checkedAt': now(),
            'files': len(manifest['files']),
        }
        return status, manifest
    except VERIFICATION_ERRORS:
        return {'status': 'failed', 'checkedAt': now(), 'code': 'BACKUP_VERIFICATION_FAILED'}, None


def restore_status(snapshot, restored, verified, manifest):
    try:
        if manifest is None:
            raise ValueError('Backup failed verification')
        receipt = json.loads(safe_file(restored, 'restore-verification.json').read_text(encoding='utf-8'))
        if receipt['snapshot'] != str(snapshot) or receipt['database'] != manifest['database']:
            raise ValueError('Restore receipt belongs to another snapshot')
        files = {relative: entry for relative, entry in manifest['files'].items() if relative.startswith('server/')}
        if receipt['verifiedFiles'] != len(files):
            raise ValueError('Incomplete restore receipt')
        for relative, expected in files.items():
            file = safe_file(restored, relative)
            if file.stat().st_size != expected['size'] or sha256(file) != expected['sha256']:
                raise ValueError('Restored file differs from snapshot')
        return {
            'status': 'verified', 'snapshotId': verified['id'], 'restoredAt': timestamp(receipt['verifiedAt']),
            'checkedAt': now(), 'files': len(files),
        }
    except VERIFICATION_ERRORS:
        return {'status': 'failed', 'checkedAt': now(), 'code': 'RESTORE_VERIFICATION_FAILED'}


def read_previous(output):
    if output.is_symlink():
        raise ValueError('Status report destination must be a regular file')
    if not output.exists():
        return None
    if not output.is_file() or output.stat().st_size > 16 * 1024:
        raise ValueError('Status report destination must be a regular report')
    try:
        report = json.loads(output.read_text(encoding='utf-8'))
        if report['kind'] != REPORT_KIND or report['formatVersion'] != 1:
            raise ValueError('Unknown status report')
        return report
    except (KeyError, TypeError, ValueError) as error:
        raise ValueError('A different file already occupies the status report destination') from error


def write_report(output, report):
    with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=output.parent, delete=False) as stream:
        temporary = Path(stream.name)
        try:
            json.dump(report, stream, ensure_ascii=False, indent=2)
            stream.write('\n')
            stream.flush()
            os.fsync(stream.fileno())
            stream.close()
            os.replace(temporary, output)
        finally:
            temporary.unlink(missing_ok=True)


def prior_restore(report):
    restore = (report or {}).get('restore')
    if not isinstance(restore, dict):
        return None
    try:
        checked_at = timestamp(restore['checkedAt'])
        if restore['status'] == 'failed' and restore['code'] == 'RESTORE_VERIFICATION_FAILED':
            return {'status': 'failed', 'checkedAt': checked_at, 'code': restore['code']}
        if restore['status'] == 'verified' and re.fullmatch(r'[a-f0-9]{64}', restore['snapshotId']) and type(restore['files']) is int and restore['files'] >= 0:
            return {'status': 'verified', 'snapshotId': restore['snapshotId'], 'restoredAt': timestamp(restore['restoredAt']),
                    'checkedAt': checked_at, 'files': restore['files']}
    except (KeyError, TypeError, ValueError):
        return None
    return None


def report_status(snapshot, restored, output):
    snapshot = snapshot.resolve()
    restored = restored.resolve() if restored is not None else None
    output = output.absolute()
    if output.resolve().is_relative_to(snapshot) or restored and output.resolve().is_relative_to(restored):
        raise ValueError('Write the status report outside backup and restore directories')
    previous = read_previous(output)
    verified, manifest = snapshot_status(snapshot)
    restore = restore_status(snapshot, restored, verified, manifest) if restored else prior_restore(previous)
    report = {'kind': REPORT_KIND, 'formatVersion': 1, 'generatedAt': now(), 'snapshot': verified, 'restore': restore}
    write_report(output, report)
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('snapshot', type=Path, help='Existing backup to verify')
    parser.add_argument('--restored', type=Path, help='Optional restored directory to verify against the backup')
    parser.add_argument('--output', type=Path, required=True, help='Dedicated status report file')
    arguments = parser.parse_args()
    report = report_status(arguments.snapshot, arguments.restored, arguments.output)
    print(json.dumps(report, ensure_ascii=False))
    if report['snapshot']['status'] == 'failed' or arguments.restored and report['restore']['status'] == 'failed':
        raise SystemExit(1)


if __name__ == '__main__':
    main()
