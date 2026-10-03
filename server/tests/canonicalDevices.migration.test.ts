import fs from 'fs';
import os from 'os';
import path from 'path';
import { QueryTypes, Sequelize } from 'sequelize';
import { runVersionedMigrations as runMigrations } from '../src/migrations/runner';
import { VersionedMigration } from '../src/migrations/types';
import { canonicalDeviceIdentity } from '../src/migrations/006_canonical_device_identity';
import { MigrationBlockedError } from '../src/migrations/types';
import { legacyFixture } from './fixtures/legacyDevices';

const runVersionedMigrations = (database: Sequelize, registry: VersionedMigration[] = [canonicalDeviceIdentity]) => runMigrations(database, registry);

const select = (database: Sequelize, sql: string) => database.query(sql, { type: QueryTypes.SELECT });

describe.each(['memory', 'file'])('canonical device migration (%s SQLite)', (mode) => {
  let database: Sequelize;
  let temporary: string;
  beforeEach(async () => {
    temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'asuopt-migration-'));
    database = await legacyFixture(mode === 'memory' ? ':memory:' : path.join(temporary, 'copy.sqlite'));
  });
  afterEach(async () => { await database.close(); fs.rmSync(temporary, { recursive: true }); });

  it('maps by project/designation when IDs differ and preserves original values', async () => {
    const originalDevices = await select(database, 'SELECT * FROM devices');
    const originalKips = await select(database, 'SELECT * FROM kips');
    const originalDocuments = await select(database, 'SELECT * FROM document_versions');
    expect(await runVersionedMigrations(database)).toEqual([6]);
    expect(await select(database, 'SELECT * FROM device_identity_map')).toEqual([{ legacyDeviceId: 7, deviceReferenceId: 101 }]);
    expect(await select(database, 'SELECT id,deviceId,deviceReferenceId,signalId,count,createdAt FROM device_signals ORDER BY id')).toEqual([
      { id: 13, deviceId: 7, deviceReferenceId: 101, signalId: 11, count: 3, createdAt: 'original' },
      { id: 14, deviceId: 7, deviceReferenceId: 101, signalId: 12, count: 2, createdAt: 'original' },
    ]);
    expect(await select(database, 'SELECT id,posDesignation,dataCategory,systemCode,equipmentCode,lineNumber,cabinetName,extra FROM device_references')).toEqual([
      { id: 101, posDesignation: '0001', dataCategory: 'kip', systemCode: null, equipmentCode: 'E1', lineNumber: '02', cabinetName: 'Шкаф 1', extra: 'keep' },
    ]);
    expect(await select(database, 'SELECT * FROM devices')).toEqual(originalDevices);
    expect(await select(database, 'SELECT * FROM kips')).toEqual(originalKips);
    expect(await select(database, 'SELECT * FROM document_versions')).toEqual(originalDocuments);
    expect(await select(database, 'PRAGMA foreign_key_check')).toEqual([]);
    expect(await select(database, 'PRAGMA foreign_keys')).toEqual([{ foreign_keys: 1 }]);
    await expect(database.query("UPDATE device_references SET extra='' WHERE id=101")).rejects.toThrow();
    expect(await select(database, "SELECT name FROM sqlite_master WHERE name='idx_existing_reference_type'")).toHaveLength(1);
  });

  it('allows same designation in two projects and enforces project and canonical assignment constraints', async () => {
    await runVersionedMigrations(database);
    await database.query("INSERT INTO device_references(id,posDesignation,deviceType,project_id) VALUES(201,'0001','Клапан',2)");
    await expect(database.query("INSERT INTO device_references(id,posDesignation,deviceType,project_id) VALUES(202,'0001','Клапан',2)")).rejects.toThrow();
    await expect(database.query('UPDATE device_signals SET project_id=2 WHERE id=13')).rejects.toThrow();
    await expect(database.query('UPDATE device_signals SET deviceReferenceId=NULL WHERE id=13')).rejects.toThrow();
    await expect(database.query('UPDATE device_signals SET deviceReferenceId=999 WHERE id=13')).rejects.toThrow();
    await expect(database.query('INSERT INTO device_signals(deviceId,signalId,count,project_id,deviceReferenceId) VALUES(7,11,1,1,101)')).rejects.toThrow();
  });

  it('is idempotent and rejects edited revisions without modifying applied data', async () => {
    await runVersionedMigrations(database);
    const original = await select(database, 'SELECT * FROM device_references');
    expect(await runVersionedMigrations(database)).toEqual([]);
    await expect(runVersionedMigrations(database, [{ ...canonicalDeviceIdentity, revision: 'edited' }])).rejects.toThrow('revision mismatch');
    expect(await select(database, 'SELECT * FROM device_references')).toEqual(original);
    expect(await select(database, 'SELECT * FROM schema_migrations')).toHaveLength(1);
  });

  it('reports unmapped devices and rolls back the entire schema and data', async () => {
    await database.query("UPDATE devices SET deviceDesignation='unmapped'");
    const original = await select(database, 'SELECT name,sql FROM sqlite_master ORDER BY name');
    try {
      await runVersionedMigrations(database);
      throw new Error('Migration must not succeed');
    } catch (error) {
      expect(error).toBeInstanceOf(MigrationBlockedError);
      expect((error as MigrationBlockedError).issues).toContainEqual({ code: 'UNMAPPED_LEGACY_DEVICE', rows: [{ id: 7, project_id: 1, deviceDesignation: 'unmapped' }] });
    }
    expect(await select(database, 'SELECT name,sql FROM sqlite_master ORDER BY name')).toEqual(original);
    expect(await select(database, 'SELECT deviceId,count FROM device_signals ORDER BY id')).toEqual([{ deviceId: 7, count: 3 }, { deviceId: 7, count: 2 }]);
  });

  it('blocks conflicting parameter categories instead of choosing one', async () => {
    await database.query("INSERT INTO zras VALUES(6,101,'Вода')");
    await expect(runVersionedMigrations(database)).rejects.toMatchObject({ issues: expect.arrayContaining([
      { code: 'AMBIGUOUS_CATEGORY', rows: [{ id: 101 }] },
    ]) });
  });

  it('rolls back failures after rebuilding tables', async () => {
    const original = await select(database, 'SELECT * FROM device_references');
    await expect(runVersionedMigrations(database, [{ ...canonicalDeviceIdentity, async up(context) {
      await canonicalDeviceIdentity.up(context);
      throw new Error('Simulated write failure');
    } }])).rejects.toThrow('Simulated write failure');
    expect(await select(database, 'SELECT * FROM device_references')).toEqual(original);
    expect(await select(database, "SELECT name FROM sqlite_master WHERE name IN ('schema_migrations','device_identity_map')")).toEqual([]);
    expect(await select(database, 'PRAGMA foreign_key_check')).toEqual([]);
  });

  it('preserves parent links by identity', async () => {
    await database.query("INSERT INTO device_references(id,posDesignation,deviceType,project_id) VALUES(303,'0002','Система',1)");
    await database.query("INSERT INTO devices(id,deviceDesignation,project_id) VALUES(22,'0002',1)");
    await database.query('UPDATE devices SET parentId=22 WHERE id=7');
    await runVersionedMigrations(database);
    expect(await select(database, 'SELECT parentDeviceReferenceId FROM device_references WHERE id=101')).toEqual([{ parentDeviceReferenceId: 303 }]);
  });

  it('preserves AUTOINCREMENT after deleted high IDs', async () => {
    await database.query("INSERT INTO device_references(id,posDesignation,deviceType,project_id) VALUES(500,'deleted','Type',1)");
    await database.query('DELETE FROM device_references WHERE id=500');
    await runVersionedMigrations(database);
    await database.query("INSERT INTO device_references(posDesignation,deviceType,project_id) VALUES('new','Type',1)");
    expect(await select(database, "SELECT id FROM device_references WHERE posDesignation='new'")).toEqual([{ id: 501 }]);
  });

  it.each([
    ['DUPLICATE_LEGACY_IDENTITY', "INSERT INTO devices(id,deviceDesignation,project_id) VALUES(99,'0001',1)"],
    ['INVALID_ASSIGNMENT', 'UPDATE device_signals SET count=-1 WHERE id=13'],
    ['INVALID_ASSIGNED_SIGNAL_TYPE', "UPDATE signals SET type='unsupported' WHERE id=11"],
    ['DUPLICATE_ASSIGNMENT', 'INSERT INTO device_signals(id,deviceId,signalId,count,project_id) VALUES(99,7,11,1,1)'],
  ])('reports %s without applying schema changes', async (code, sql) => {
    await database.query(sql);
    await expect(runVersionedMigrations(database)).rejects.toMatchObject({ issues: expect.arrayContaining([
      expect.objectContaining({ code }),
    ]) });
    expect(await select(database, "SELECT name FROM sqlite_master WHERE name='schema_migrations'")).toEqual([]);
  });
});
