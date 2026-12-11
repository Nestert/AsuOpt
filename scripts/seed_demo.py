"""Add one editable water-treatment demo to an initialized Node.js workspace."""
import argparse
import sqlite3
from contextlib import ExitStack, closing
from datetime import datetime, timezone
from pathlib import Path

import pymupdf


CODE = 'DEMO-WATER'
LINES = range(1, 6)
SYSTEMS = {
    'IN': ('Приём воды', 'Исходная вода', 'ПЛК-01'),
    'FL': ('Фильтрация', 'Фильтрат', 'ПЛК-01'),
    'BW': ('Промывка фильтров', 'Промывная вода', 'ПЛК-02'),
    'OUT': ('Подача потребителям', 'Чистая вода', 'ПЛК-02'),
}
# Device type, unit, range and channels on each of the five parallel lines.
POINTS = {
    'PT': ('Датчик давления', 'МПа', '0–1,6', [('AI', 'Давление')]),
    'FT': ('Расходомер', 'м³/ч', '0–100', [('AI', 'Расход')]),
    'TT': ('Датчик температуры', '°C', '0–80', [('AI', 'Температура')]),
    'LSH': ('Сигнализатор уровня', '', '', [('DI', 'Верхний уровень')]),
    'XV': ('Клапан отсечной', '', '', [('DI', 'Открыт'), ('DI', 'Закрыт'), ('DO', 'Открыть')]),
    'FCV': ('Клапан регулирующий', '', '', [('AO', 'Задание положения'), ('AI', 'Положение')]),
}


def populate(db, project):
    now = datetime.now(timezone.utc).isoformat(timespec='milliseconds', sep=' ')

    def insert(table, **fields):
        fields.update(project_id=project, createdAt=now, updatedAt=now)
        sql = f"INSERT INTO {table} ({','.join(fields)}) VALUES ({','.join('?' for _ in fields)})"
        return db.execute(sql, tuple(fields.values())).lastrowid

    signals = {}
    for kind, (title, _, _, channels) in POINTS.items():
        for io, name in channels:
            label = f'{CODE} · {kind} · {name}'
            if db.execute('SELECT 1 FROM signals WHERE name=? AND type=?', (label, io)).fetchone():
                raise ValueError(f'Сигнал уже существует: {label}')
            signals[kind, io, name] = insert(
                'signals', name=label, type=io, description=name, category=title, totalCount=len(SYSTEMS) * len(LINES),
                connectionType='4–20 мА' if io.startswith('A') else 'Дискретный', voltage='24 V DC')

    # Keep the historic fixture IDs stable for older stands. Signal resolution
    # in current builds uses project and designation, never ID equality.
    device_id = db.execute("""SELECT coalesce(max(seq),0) FROM sqlite_sequence
                              WHERE name IN ('devices','device_references')""").fetchone()[0]
    for system, (area, medium, plc) in SYSTEMS.items():
        for line in LINES:
            number = f'{line:02}'
            for kind, (title, unit, scale, channels) in POINTS.items():
                device_id += 1
                tag = f'{system}-{number}-{kind}'
                description = f'{title} · {area}, линия {number}'
                base = dict(id=device_id, deviceType=title, description=description, systemCode=system)
                insert('device_references', **base, posDesignation=tag, parentSystem=area,
                       plcType=plc, exVersion='Общепромышленное')
                insert('devices', **base, deviceDesignation=tag, equipmentCode=kind,
                       lineNumber=number, cabinetName=f'ШУ-{system}')
                details = dict(deviceReferenceId=device_id, unitArea=area, plc=plc,
                               exVersion='Общепромышленное', note='Учебные данные')
                if kind in ('XV', 'FCV'):
                    control = kind == 'FCV'
                    insert('zras', **details, category=title, deviceDescription=description,
                           designType='Фланцевый', valveType='Проходной' if control else 'Шаровой',
                           actuatorType='Пневматический', nominalDiameter='DN 80' if line < 4 else 'DN 100',
                           pressureRating='PN 16', pipeMaterial='Сталь', medium=medium,
                           pipePosition='Горизонтальное', emergencyPosition='Закрыт',
                           positionSensor='4–20 мА' if control else 'Два концевых выключателя',
                           positionerType='Электропневматический' if control else None,
                           solenoidType=None if control else '3/2, 24 V DC', operation='Дистанционное')
                else:
                    insert('kips', **details, section=f'Линия {number}', measureUnit=unit, scale=scale,
                           measuringLimits=f'{scale} {unit}' if scale else 'Верхний уровень',
                           manufacturer='ДемоПрибор' if line < 4 else 'ДемоСенсор',
                           article=f'DEMO-{kind}-{system}', power='24 V DC', controlPoints=1,
                           responsibilityZone='КИПиА', environmentCharacteristics=medium,
                           connectionScheme='Сухой контакт' if kind == 'LSH' else '4–20 мА',
                           signalPurpose='Сигнализация' if kind == 'LSH' else 'Измерение')
                for io, name in channels:
                    insert('device_signals', deviceId=device_id, signalId=signals[kind, io, name], count=1)


def schedule(system, version, rows):
    with pymupdf.open() as pdf:
        page = pdf.new_page()
        page.insert_font(fontname='Demo', fontbuffer=pymupdf.Font('helv').buffer)
        blue = (0.04, 0.26, 0.36)

        def text(x, y, value, size=10):
            page.insert_text((x, y), value, fontname='Demo', fontsize=size, color=blue)

        text(32, 38, f'{CODE}    /    Учебный проект')
        text(459, 38, f'{system}    /    Версия {version}')
        text(32, 76, SYSTEMS[system][0] + ' · Ведомость оборудования', 17)
        for x, heading in zip((32, 140, 330, 459), ('Позиция', 'Устройство', 'Диапазон / DN', 'ПЛК')):
            text(x, 111, heading)
        for i, (tag, title, limits, plc) in enumerate(rows):
            y = 134 + 21 * i
            page.draw_line((32, y - 15), (560, y - 15), color=(0.78, 0.85, 0.89), width=0.5)
            if tag == 'IN-01-PT' and version == 1:
                limits = '0–1,0 МПа'
            for x, value in zip((32, 140, 330, 459), (tag, title, limits, plc)):
                text(x, y, value)
        text(32, 800, 'Синтетические данные для проверки реестра. Не использовать для проектирования.', 9)
        return pdf.tobytes(deflate=True)


def documents(db, project, server, rollback):
    root = server / 'uploads/documents'
    if not root.resolve().is_relative_to(server):
        raise ValueError('Каталог uploads/documents вне стенда')
    for system, (area, _, _) in SYSTEMS.items():
        rows = db.execute("""SELECT r.posDesignation,r.deviceType,coalesce(k.measuringLimits,z.nominalDiameter),r.plcType
                             FROM device_references r LEFT JOIN kips k ON k.deviceReferenceId=r.id
                             LEFT JOIN zras z ON z.deviceReferenceId=r.id
                             WHERE r.project_id=? AND r.systemCode=? ORDER BY r.posDesignation""",
                          (project, system)).fetchall()
        doc = db.execute('INSERT INTO documents (project_id,name,description,created_at,updated_at) VALUES (?,?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)',
                         (project, f'{system} · {area}', 'Учебная ведомость оборудования')).lastrowid
        folder = root / str(doc)
        folder.mkdir(parents=True, exist_ok=False)
        rollback.callback(folder.rmdir)
        filename = f'{CODE}-{system}.pdf'
        for version in ([1, 2] if system == 'IN' else [1]):
            path = folder / f'v{version}_{filename}'
            data = schedule(system, version, rows)
            with path.open('xb') as stream:
                rollback.callback(path.unlink, missing_ok=True)
                stream.write(data)
            comment = 'Первичный выпуск' if version == 1 else 'IN-01-PT · диапазон изменён с 0–1,0 до 0–1,6 МПа'
            db.execute("""INSERT INTO document_versions
                          (document_id,version_number,filename,storage_path,mime_type,file_size,change_comment,created_at)
                          VALUES (?,?,?,?,?,?,?,CURRENT_TIMESTAMP)""",
                       (doc, version, filename, path.relative_to(server).as_posix(), 'application/pdf', len(data), comment))


def seed(workspace):
    server = (workspace / 'server').resolve()
    uri = (server / 'database.sqlite').as_uri() + '?mode=rw'
    # Closing an uncommitted connection rolls back SQL. Remove only files created here.
    with closing(sqlite3.connect(uri, uri=True)) as db, ExitStack() as rollback:
        db.execute('PRAGMA foreign_keys=ON')
        db.execute('BEGIN IMMEDIATE')
        if db.execute('PRAGMA table_info(schema_migrations)').fetchone():
            raise ValueError('Требуется стенд Node.js до миграции Go')
        for table in ('devices', 'device_references', 'kips', 'zras', 'signals', 'device_signals'):
            if 'project_id' not in {row[1] for row in db.execute(f'PRAGMA table_info({table})')}:
                raise ValueError(f'{table}: нет project_id. Перезапустите локальный сервер Node.js для миграции.')
        existing = db.execute('SELECT id FROM projects WHERE code=? COLLATE NOCASE', (CODE,)).fetchone()
        if existing:
            print(f'{CODE} already exists, unchanged. project={existing[0]}')
            return
        project = db.execute("INSERT INTO projects (code,name,description,status,created_at,updated_at) VALUES (?,?,?,'active',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",
                             (CODE, 'Демо · Водоподготовка', 'Синтетические данные для проверки АСУ ТП')).lastrowid
        populate(db, project)
        documents(db, project, server, rollback)
        if db.execute('PRAGMA foreign_key_check').fetchone():
            raise ValueError('Ошибка внешних ключей')
        db.commit()
        rollback.pop_all()
    print(f'{CODE} created. /?project={project}&section=devices')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--workspace', required=True, type=Path, help='Node.js workspace containing server/database.sqlite')
    seed(parser.parse_args().workspace)
