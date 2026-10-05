import fs from 'fs';
import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';
import { QueryTypes, Sequelize } from 'sequelize';
import { engineeringFixture } from './fixtures/engineering';
import { migrations, runVersionedMigrations } from '../src/migrations/runner';
import { wiringConnections, wiringIdentityTables } from '../src/migrations/019_wiring_connections';
import { SignalInstances } from '../src/services/SignalInstances';
import { IoPlacementStructure } from '../src/services/IoPlacementStructure';

const registry = [...migrations.filter(item => item.version <= 18), wiringConnections];
const stamp = '2026-10-05T00:00:00.000Z';
describe('019 project-scoped physical wiring', () => {
  let directory: string, database: Sequelize;
  const rows = (sql: string) => database.query(sql, { type: QueryTypes.SELECT });
  const sql = (query: string, replacements: Record<string, unknown> = {}) => database.query(query, { replacements });
  const cable = async (project = 1) => { const id = randomUUID(); await sql('INSERT INTO wire_cables(id,project_id,label,created_by,created_at,updated_at) VALUES(:id,:project,:id,1,:stamp,:stamp)', { id, project, stamp }); return id; };
  const core = async (cableId: string, project = 1) => { const id = randomUUID(); await sql("INSERT INTO wire_cores(id,project_id,cable_id,label,kind,created_by,created_at,updated_at) VALUES(:id,:project,:cableId,:id,'core',1,:stamp,:stamp)", { id, project, cableId, stamp }); return id; };
  const point = async (project = 1) => { const id = randomUUID(); await sql("INSERT INTO wire_points(id,project_id,kind,label,created_by,created_at,updated_at) VALUES(:id,:project,'junction',:id,1,:stamp,:stamp)", { id, project, stamp }); return id; };
  const connection = async (coreId: string, project = 1, from: string | null = null, to: string | null = null) => { const id = randomUUID(); await sql("INSERT INTO wire_connections(id,project_id,kind,core_id,from_point_id,to_point_id,sharing_kind,created_by,created_at,updated_at) VALUES(:id,:project,'core',:coreId,:from,:to,'exclusive',1,:stamp,:stamp)", { id, project, coreId, from, to, stamp }); return id; };
  const circuit = async (project = 1) => { const id = randomUUID(); await sql("INSERT INTO wire_circuits(id,project_id,label,kind,created_by,created_at,updated_at) VALUES(:id,:project,:id,'power',1,:stamp,:stamp)", { id, project, stamp }); return id; };
  const member = (circuitId: string, connectionId: string, project = 1) => sql('INSERT INTO wire_circuit_connections(project_id,circuit_id,connection_id) VALUES(:project,:circuitId,:connectionId)', { project, circuitId, connectionId });
  beforeEach(async () => { directory = fs.mkdtempSync(path.join(os.tmpdir(), 'asuopt-wiring-migration-')); database = await engineeringFixture(path.join(directory, 'database.sqlite'), 18); });
  afterEach(async () => { await database.close(); fs.rmSync(directory, { recursive: true, force: true }); });

  test('preserves nonempty original tables, custom SQL objects, detailed signals and hardware without inferred wiring', async () => {
    const signals = new SignalInstances(database), input = { deviceId: 101, signalId: 11, count: 1, nature: 'physical' as const }, preview = await signals.preview(1, input);
    await signals.detail(1, { ...input, previewToken: preview.previewToken, requestKey: randomUUID() }, 1);
    await new IoPlacementStructure(database).createCabinet(1, { name: '0001_Исходный шкаф', location: null, description: ' Сохранить ' }, 1);
    await sql('CREATE INDEX idx_before_wiring ON device_references(project_id,deviceType)');
    await sql('CREATE TRIGGER before_wiring_probe AFTER INSERT ON device_references BEGIN SELECT 1; END');
    const tables = (await rows("SELECT name FROM sqlite_master WHERE type='table' AND name NOT IN ('schema_migrations','sqlite_sequence')")) as Array<{ name: string }>;
    const before = new Map<string, unknown>(); for (const table of tables) before.set(table.name, await rows('SELECT * FROM "' + table.name + '" ORDER BY rowid'));
    const objects = await rows("SELECT name,sql FROM sqlite_master WHERE name IN ('idx_before_wiring','before_wiring_probe') ORDER BY name");
    expect(await runVersionedMigrations(database, registry)).toEqual([19]);
    for (const table of tables) expect(await rows('SELECT * FROM "' + table.name + '" ORDER BY rowid')).toEqual(before.get(table.name));
    expect(await rows("SELECT name,sql FROM sqlite_master WHERE name IN ('idx_before_wiring','before_wiring_probe') ORDER BY name")).toEqual(objects);
    for (const name of [...wiringIdentityTables, 'wire_circuit_connections', 'wire_circuit_instances', 'wire_audit_events']) expect(await rows('SELECT * FROM ' + name)).toEqual([]);
    expect(await runVersionedMigrations(database, registry)).toEqual([]);
    expect(await rows('PRAGMA foreign_key_check')).toEqual([]); expect(await rows('PRAGMA integrity_check')).toEqual([{ integrity_check: 'ok' }]);
  });
  test('rejects cross-project owners, ends, cores and membership while retaining explicit missing ends', async () => {
    await runVersionedMigrations(database, registry);
    const c = await cable(), conductor = await core(c), p = await point(), edge = await connection(conductor, 1, p, null);
    expect(await rows('SELECT to_point_id FROM wire_connections')).toEqual([{ to_point_id: null }]);
    await expect(core(c, 2)).rejects.toThrow(); await expect(connection(conductor, 2)).rejects.toThrow();
    const foreignCore = await core(await cable(2), 2); await expect(connection(foreignCore, 2, p)).rejects.toThrow();
    await expect(member(await circuit(2), edge, 2)).rejects.toThrow();
    await expect(sql("INSERT INTO wire_points(id,project_id,kind,label,device_id,created_by,created_at,updated_at) VALUES(:id,2,'device','01',101,1,:stamp,:stamp)", { id: randomUUID(), stamp })).rejects.toThrow();
    await expect(sql("INSERT INTO wire_points(id,project_id,kind,label,created_by,created_at,updated_at) VALUES(:id,1,'device','01',1,:stamp,:stamp)", { id: randomUUID(), stamp })).rejects.toThrow();
    await expect(sql('DELETE FROM wire_points WHERE id=:id', { id: p })).rejects.toThrow();
    expect(await rows('PRAGMA foreign_key_check')).toEqual([]);
  });
  test('a core has one physical connection and sharing requires a reason and consistent circuit membership', async () => {
    await runVersionedMigrations(database, registry); const conductor = await core(await cable()), edge = await connection(conductor), first = await circuit(), second = await circuit();
    await expect(connection(conductor)).rejects.toThrow(); await member(first, edge); await expect(member(second, edge)).rejects.toThrow();
    await expect(sql("UPDATE wire_connections SET sharing_kind='shared',sharing_reason='' WHERE id=:id", { id: edge })).rejects.toThrow();
    await sql("UPDATE wire_connections SET sharing_kind='shared',sharing_reason=' Общее питание по схеме ' WHERE id=:id", { id: edge }); await member(second, edge);
    expect(await rows('SELECT COUNT(*) AS total FROM wire_connections')).toEqual([{ total: 1 }]);
    await expect(sql("UPDATE wire_connections SET sharing_kind='exclusive',sharing_reason=NULL WHERE id=:id", { id: edge })).rejects.toThrow();
    await expect(sql('UPDATE wire_circuit_connections SET circuit_id=:first WHERE circuit_id=:second', { first, second })).rejects.toThrow();
    await sql('DELETE FROM wire_circuit_connections WHERE circuit_id=:id', { id: second }); await sql("UPDATE wire_connections SET sharing_kind='exclusive',sharing_reason=NULL WHERE id=:id", { id: edge });
    expect(await rows('PRAGMA foreign_key_check')).toEqual([]);
  });
  test('protects physical identities and canonical references, and rolls back a late error atomically', async () => {
    await runVersionedMigrations(database, registry); const firstCable = await cable(), secondCable = await cable(), conductor = await core(firstCable), p = randomUUID();
    await sql("INSERT INTO wire_points(id,project_id,kind,label,device_id,created_by,created_at,updated_at) VALUES(:id,1,'device','0001',101,1,:stamp,:stamp)", { id: p, stamp });
    await expect(sql('UPDATE wire_cores SET cable_id=:id WHERE id=:core', { id: secondCable, core: conductor })).rejects.toThrow();
    await expect(sql("UPDATE wire_points SET kind='junction',device_id=NULL WHERE id=:id", { id: p })).rejects.toThrow();
    await expect(sql('DELETE FROM device_references WHERE id=101')).rejects.toThrow();
    await expect(sql('UPDATE wire_cables SET id=:newId WHERE id=:id', { newId: randomUUID(), id: secondCable })).rejects.toThrow();
    const before = await rows('SELECT * FROM wire_connections');
    await expect(database.transaction(async transaction => {
      await database.query("INSERT INTO wire_connections(id,project_id,kind,core_id,from_point_id,sharing_kind,created_by,created_at,updated_at) VALUES(:id,1,'core',:core,:point,'exclusive',1,:stamp,:stamp)", { replacements: { id: randomUUID(), core: conductor, point: p, stamp }, transaction });
      await database.query("INSERT INTO wire_circuits(id,project_id,label,kind,created_by,created_at,updated_at) VALUES(:id,1,'bad','invented',1,:stamp,:stamp)", { replacements: { id: randomUUID(), stamp }, transaction });
    })).rejects.toThrow();
    expect(await rows('SELECT * FROM wire_connections')).toEqual(before); expect(await rows('PRAGMA foreign_key_check')).toEqual([]);
  });
});
