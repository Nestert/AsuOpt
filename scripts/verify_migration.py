#!/usr/bin/env python3
"""Compare a migrated rehearsal to a certified snapshot without modifying either."""
import argparse
import json
from contextlib import closing
from pathlib import Path
from backup_workspace import connect_readonly, quote, sha256, verify


def verify_migration(snapshot, rehearsal):
    manifest = verify(snapshot)
    if (snapshot / 'INCOMPLETE').exists():
        raise ValueError('Snapshot is incomplete')
    baseline_db = snapshot / manifest['databasePath']
    rehearsal_db = rehearsal / manifest['databasePath']
    report = {'originalColumnsPreserved': {}, 'uploadsUnchanged': True}
    with closing(connect_readonly(baseline_db)) as baseline, closing(connect_readonly(rehearsal_db)) as migrated:
        for name in manifest['database']['tables']:
            columns = [row[1] for row in baseline.execute(f'PRAGMA table_info({quote(name)})')]
            sql = f'SELECT {", ".join(quote(column) for column in columns)} FROM {quote(name)} ORDER BY rowid'
            original = baseline.execute(sql).fetchall()
            updated = migrated.execute(sql).fetchall()
            if original != updated:
                raise ValueError(f'Original records or values changed: {name}')
            report['originalColumnsPreserved'][name] = len(updated)
        report['foreignKeyViolations'] = list(migrated.execute('PRAGMA foreign_key_check'))
        report['integrity'] = [row[0] for row in migrated.execute('PRAGMA integrity_check')]
        if report['foreignKeyViolations'] or report['integrity'] != ['ok']:
            raise ValueError('Migrated database failed integrity / foreign key checks')
        null_assignments = migrated.execute('SELECT COUNT(*) FROM device_signals WHERE deviceReferenceId IS NULL').fetchone()[0]
        if null_assignments:
            raise ValueError('Assignments with missing canonical device reference')
        report['canonicalAssignments'] = migrated.execute('SELECT COUNT(*) FROM device_signals').fetchone()[0]
        report['deviceCategories'] = dict(migrated.execute('SELECT dataCategory,COUNT(*) FROM device_references GROUP BY dataCategory'))
    for relative, expected in manifest['files'].items():
        if relative.startswith('server/uploads/'):
            if sha256(rehearsal / relative) != expected['sha256']:
                raise ValueError(f'Upload changed: {relative}')
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('snapshot', type=Path)
    parser.add_argument('rehearsal', type=Path)
    parser.add_argument('--report', type=Path, required=True, help='New JSON report, never overwritten')
    args = parser.parse_args()
    result = verify_migration(args.snapshot, args.rehearsal)
    with args.report.open('x', encoding='utf-8') as output:
        json.dump(result, output, ensure_ascii=False, indent=2)
        output.write('\n')
    print(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    main()
