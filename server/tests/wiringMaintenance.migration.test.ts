import fs from 'fs';
import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';
import { QueryTypes, Sequelize } from 'sequelize';
import { engineeringFixture } from './fixtures/engineering';
import { runVersionedMigrations } from '../src/migrations/runner';
import { canonicalSchemaCheck } from '../src/services/CanonicalSchema';
import { extendSqliteTable } from '../src/migrations/sqliteTable';

describe('020 wiring maintenance receipt capability', () => {
  let directory: string, database: Sequelize;
  const rows = (sql: string) => database.query(sql, { type: QueryTypes.SELECT });
  beforeEach(async () => { directory = fs.mkdtempSync(path.join(os.tmpdir(), 'asuopt-wire-maint-migration-')); database = await engineeringFixture(path.join(directory, 'db.sqlite'), 19); });
  afterEach(async () => { await database.close(); fs.rmSync(directory, { recursive: true, force: true }); });
  test('preserves all old receipts, extra columns and SQL objects; allows the new operation and repeats safely', async () => {
    await database.query('ALTER TABLE maintenance_operations ADD COLUMN extra TEXT');
    await database.query("INSERT INTO maintenance_operations(id,action,project_id,actor_id,fingerprint,result,created_at,extra) VALUES('original','project_delete',77,1,'old-key','{\"operationId\":\"original\"}','old-stamp','keep')");
    await database.query('CREATE INDEX old_maintenance_actor ON maintenance_operations(actor_id)');
    await database.query('CREATE TRIGGER old_maintenance_probe AFTER INSERT ON maintenance_operations BEGIN SELECT 1; END');
    const tables = await database.query<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table' AND name NOT IN ('schema_migrations','sqlite_sequence')", { type: QueryTypes.SELECT }), before = new Map<string, unknown>();
    for (const table of tables) before.set(table.name, await rows('SELECT * FROM "' + table.name + '" ORDER BY rowid'));
    const objects = await rows("SELECT name,sql FROM sqlite_master WHERE name IN ('old_maintenance_actor','old_maintenance_probe') ORDER BY name");
    expect(await runVersionedMigrations(database)).toEqual([20, 21, 22, 23, 24]);
    for (const table of tables) expect(await rows('SELECT * FROM "' + table.name + '" ORDER BY rowid')).toEqual(before.get(table.name));
    expect(await rows("SELECT name,sql FROM sqlite_master WHERE name IN ('old_maintenance_actor','old_maintenance_probe') ORDER BY name")).toEqual(objects);
    await database.query("INSERT INTO maintenance_operations(id,action,project_id,actor_id,fingerprint,result,created_at) VALUES(:id,'project_wiring',1,1,'key','{}','stamp')", { replacements: { id: randomUUID() } });
    await expect(database.query("INSERT INTO maintenance_operations(id,action,actor_id,fingerprint,result,created_at) VALUES('bad','invented',1,'key','{}','stamp')")).rejects.toThrow();
    expect(await runVersionedMigrations(database)).toEqual([]); expect(await rows('PRAGMA foreign_key_check')).toEqual([]); expect(await rows('PRAGMA integrity_check')).toEqual([{ integrity_check: 'ok' }]);
  });
  test('readiness requires the new migration and its actual action constraint', async () => {
    await database.query('CREATE TABLE users(id INTEGER PRIMARY KEY,username TEXT,email TEXT,password TEXT,role TEXT,is_active INTEGER,created_at TEXT,updated_at TEXT)');
    expect(await canonicalSchemaCheck(database)).toMatchObject({ ready: false, code: 'MIGRATIONS_REQUIRED' });
    await runVersionedMigrations(database); expect(await canonicalSchemaCheck(database)).toMatchObject({ ready: true, details: { version: 24 } });
    await database.transaction(async transaction => extendSqliteTable({ database, transaction }, 'maintenance_operations', [], false, definition => /^action\s/i.test(definition) ? "action TEXT NOT NULL CHECK(action IN ('project_devices','project_assignments','project_delete','unused_signals'))" : definition));
    expect(await canonicalSchemaCheck(database)).toMatchObject({ ready: false, code: 'SCHEMA_CHECK_MISSING' });
  });
});
