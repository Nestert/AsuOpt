"""Offline upgrade, called only after a verified non-overwriting restore."""
import sqlite3
import uuid
from contextlib import closing
from pathlib import Path


def prepare(destination, sha256, write_json):
    base = destination/'server'
    (base/'uploads/documents').mkdir(exist_ok=True)
    db_file = base/'database.sqlite'
    here = Path(__file__).resolve().parent
    scripts = here.parent/'server/src/migrations'
    with closing(sqlite3.connect(db_file)) as db:
        def columns(table):
            return [r[1] for r in db.execute(f'PRAGMA table_info({table})')]

        # backup_workspace restored a verified snapshot to a new directory.
        # Preserve all issue bytes and workspace identity when upgrading a pilot.
        extension = here/'011_loops.sql'
        workbooks = here/'012_workbooks.sql'
        if columns('pilot_workspace'):
            rows = db.execute('SELECT id,schema_version,unresolved FROM pilot_workspace').fetchall()
            if len(rows) != 1 or rows[0][1] not in (10, 11):
                raise ValueError('Expected a master, 010 or 011 snapshot. Use restore for 012.')
            identity, version, missing = rows[0]
            db.execute('PRAGMA foreign_keys=ON')
            steps = [extension, workbooks] if version == 10 else [workbooks]
            db.executescript('BEGIN IMMEDIATE;\n'+'\n'.join(f.read_text(encoding='utf-8') for f in steps))
            db.execute('UPDATE pilot_workspace SET schema_version=12')
            if db.execute('PRAGMA foreign_key_check').fetchone() or db.execute('PRAGMA integrity_check').fetchall()!=[('ok',)]:
                raise ValueError('Pilot upgrade integrity failure')
            db.commit()
            write_json(destination/'pilot.json',dict(id=identity,schema=12,unresolved=missing,sha256=sha256(db_file)))
            print(f'Pilot schema 012. Unresolved links: {missing}')
            return

        expected = 'id posDesignation deviceType description parentSystem systemCode plcType exVersion project_id createdAt updatedAt'
        if columns('device_references') != expected.split() or columns('schema_migrations'):
            raise ValueError('Expected the master schema, unsupported or already migrated database')
        if db.execute('PRAGMA foreign_key_check').fetchone():
            raise ValueError('Source contains broken foreign keys')
        for table, required in {'projects':'status code settings', 'users':'role password is_active',
                                'kips':'deviceReferenceId', 'zras':'deviceReferenceId', 'devices':'deviceDesignation project_id',
                                'signals':'name type', 'device_signals':'signalId deviceId count',
                                'documents':'project_id', 'document_versions':'document_id storage_path'}.items():
            if not set(required.split()).issubset(columns(table)):
                raise ValueError(f'Unexpected schema for {table}')
        counts = {t: db.execute(f'SELECT COUNT(*) FROM {t}').fetchone()[0] for t in
                  ('device_references','documents','document_versions','device_signals','signals','kips','zras')}
        old = db.execute('SELECT * FROM device_references ORDER BY id').fetchall()
        # Table reconstruction must not cascade into instrument records.
        db.execute('PRAGMA foreign_keys=OFF')
        sql = [next(scripts.glob(f'{i:03}_*.sql')) for i in range(5, 10)]
        sql.extend([here/'010_engineering.sql',extension,workbooks])
        db.executescript('BEGIN IMMEDIATE;\n'+'\n'.join(f.read_text(encoding='utf-8') for f in sql))
        if old != [r[:-1] for r in db.execute('SELECT * FROM device_references ORDER BY id')]:
            raise ValueError('Device preservation failed')
        for table in ('kips','zras'):
            if 'project_id' not in columns(table):
                db.execute(f'ALTER TABLE {table} ADD COLUMN project_id INTEGER')
                db.execute(f'UPDATE {table} SET project_id=(SELECT project_id FROM device_references WHERE id=deviceReferenceId)')
        # A master catalogue without project_id is global. Scope it explicitly per project.
        if 'project_id' in columns('signals'):
            db.execute('INSERT INTO project_signals(project_id,signal_id) SELECT project_id,id FROM signals')
        else:
            db.execute('INSERT INTO project_signals(project_id,signal_id) SELECT p.id,s.id FROM projects p CROSS JOIN signals s')
        if 'project_id' in columns('device_type_signals'):
            db.execute("""INSERT INTO signal_requirements SELECT project_id,device_type,ai_count,ao_count,di_count,do_count
                FROM device_type_signals""")
        # Numeric IDs are local to their own table. Refuse ambiguous matches,
        # even if only one of the duplicate devices currently carries a signal.
        mismatch = 'a.project_id IS NOT d.project_id' if 'project_id' in columns('device_signals') else '0'
        db.execute(f"""CREATE TEMP TABLE matched AS
            WITH names AS (
                SELECT project_id,deviceDesignation,COUNT(*) n FROM devices GROUP BY project_id,deviceDesignation
            )
            SELECT a.rowid source,d.project_id project,r.id reference,a.signalId signal,a.count quantity,
              CASE WHEN d.id IS NULL THEN 'missing_device'
                   WHEN {mismatch} OR s.signal_id IS NULL THEN 'project_mismatch'
                   WHEN names.n>1 THEN 'ambiguous_device'
                   WHEN r.id IS NULL OR trim(d.deviceDesignation)='' THEN 'missing_reference'
                   WHEN count(*) OVER (PARTITION BY a.deviceId,a.signalId)>1 THEN 'duplicate_assignment'
                   WHEN a.count IS NULL OR a.count<0 OR a.count<>CAST(a.count AS INTEGER) THEN 'invalid_count'
              END reason
            FROM device_signals a LEFT JOIN devices d ON d.id=a.deviceId
            LEFT JOIN names ON names.project_id=d.project_id AND names.deviceDesignation=d.deviceDesignation
            LEFT JOIN device_references r ON r.project_id=d.project_id AND r.posDesignation=d.deviceDesignation
            LEFT JOIN project_signals s ON s.project_id=d.project_id AND s.signal_id=a.signalId""")
        db.execute("""INSERT INTO assignments SELECT project,reference,signal,quantity FROM matched WHERE reason IS NULL""")
        problems = [dict(table='device_signals',id=row,reason=reason) for row,reason in
                    db.execute("SELECT source,reason FROM matched WHERE reason IS NOT NULL ORDER BY source")]
        if counts['device_signals'] != db.execute('SELECT count(*) FROM assignments').fetchone()[0] + len(problems):
            raise ValueError('Unexpected assignment count')
        for table in ('kips','zras'):
            problems.extend(dict(table=table,id=row,reason='missing_reference') for row, in db.execute(f"""
                SELECT k.id FROM {table} k LEFT JOIN device_references d
                ON d.id=k.deviceReferenceId AND d.project_id=k.project_id WHERE d.id IS NULL ORDER BY k.id"""))
        missing = len(problems)
        if missing:
            write_json(destination/'pilot-unresolved.json',problems)
        for vid, path, size in db.execute('SELECT id,storage_path,file_size FROM document_versions'):
            file = (base/path).resolve()
            if not file.is_relative_to((base/'uploads/documents').resolve()) or not file.is_file():
                raise ValueError(f'Missing document version {vid}')
            if size is not None and file.stat().st_size != size:
                raise ValueError(f'Invalid size for version {vid}')
            db.execute('INSERT INTO pilot_files VALUES(?,?)', (vid, sha256(file)))
        identity = str(uuid.uuid4())
        db.execute('INSERT INTO pilot_workspace VALUES(?,12,?)', (identity,missing))
        if db.execute('PRAGMA foreign_key_check').fetchone() or db.execute('PRAGMA integrity_check').fetchall()!=[('ok',)]:
            raise ValueError('Migration integrity failure')
        for table,count in counts.items():
            if count != db.execute(f'SELECT COUNT(*) FROM {table}').fetchone()[0]:
                raise ValueError(f'Row count changed in {table}')
        db.commit()
    write_json(destination/'pilot.json', dict(id=identity, schema=12, unresolved=missing,
                                             counts=counts, sha256=sha256(db_file)))
    print(f'Pilot schema 012. Unresolved links: {missing}. Counts: {counts}')
