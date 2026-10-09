import { randomUUID } from 'crypto';
import { QueryTypes, Sequelize, Transaction } from 'sequelize';
import { ApiError } from '../errors/ApiError';
import { quoteIdentifier } from '../migrations/sqliteTable';
import { wiringTables } from './WiringDatabase';

type Owners = {
  devices: ReadonlyMap<number, number>;
  instances: ReadonlyMap<string, string>;
  io: ReadonlyMap<string, ReadonlyMap<string, string>>;
};

/** Part of the existing project-copy transaction, after device/instance/I/O owners have been mapped. */
export async function copyWiring(database: Sequelize, sourceProjectId: number, targetProjectId: number, owners: Owners, actorId: number, stamp: string, transaction: Transaction) {
  const maps = new Map<string, Map<string, string>>();
  const select = (table: string, order: string) => database.query<Record<string, unknown>>(`SELECT * FROM ${quoteIdentifier(table)} WHERE project_id=:projectId ORDER BY ${order}`, { replacements: { projectId: sourceProjectId }, type: QueryTypes.SELECT, transaction });
  const insert = async (table: string, row: Record<string, unknown>) => {
    const keys = Object.keys(row);
    await database.query(`INSERT INTO ${quoteIdentifier(table)}(${keys.map(quoteIdentifier).join(',')}) VALUES(${keys.map((_, index) => ':v' + index).join(',')})`, { replacements: Object.fromEntries(keys.map((key, index) => ['v' + index, row[key]])), transaction });
  };
  const mapped = (ids: ReadonlyMap<string, string> | undefined, id: unknown) => {
    const result = ids?.get(String(id));
    if (!result) throw new ApiError(409, 'PROJECT_COPY_INVALID_WIRING', 'Связь проводки не принадлежит исходному проекту');
    return result;
  };
  const dependencies: Record<string, Record<string, string>> = {
    wire_cores: { cable_id: 'wire_cables' },
    wire_points: { strip_id: 'wire_strips' },
    wire_connections: { core_id: 'wire_cores', from_point_id: 'wire_points', to_point_id: 'wire_points' },
  };
  for (const table of Object.values(wiringTables)) {
    const ids = new Map<string, string>(); maps.set(table, ids);
    for (const row of await select(table, 'id')) {
      const id = randomUUID(), copy: Record<string, unknown> = { ...row, id, project_id: targetProjectId, created_by: actorId, created_at: stamp, updated_at: stamp };
      ids.set(String(row.id), id);
      for (const [field, parent] of Object.entries(dependencies[table] ?? {})) if (row[field] != null) copy[field] = mapped(maps.get(parent), row[field]);
      if (row.device_id != null) {
        const device = owners.devices.get(Number(row.device_id));
        if (device === undefined) throw new ApiError(409, 'PROJECT_COPY_INVALID_WIRING', 'Контакт устройства не принадлежит исходному проекту');
        copy.device_id = device;
      }
      if (row.channel_id != null) copy.channel_id = mapped(owners.io.get('io_channels'), row.channel_id);
      if (row.cabinet_id != null) copy.cabinet_id = mapped(owners.io.get('io_cabinets'), row.cabinet_id);
      await insert(table, copy);
    }
  }
  for (const row of await select('wire_circuit_connections', 'circuit_id,connection_id')) await insert('wire_circuit_connections', { ...row, project_id: targetProjectId, circuit_id: mapped(maps.get('wire_circuits'), row.circuit_id), connection_id: mapped(maps.get('wire_connections'), row.connection_id) });
  for (const row of await select('wire_circuit_instances', 'circuit_id,instance_id')) await insert('wire_circuit_instances', { ...row, project_id: targetProjectId, circuit_id: mapped(maps.get('wire_circuits'), row.circuit_id), instance_id: mapped(owners.instances, row.instance_id) });
}
