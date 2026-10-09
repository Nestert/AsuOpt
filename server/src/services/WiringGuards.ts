import { QueryTypes, Sequelize, Transaction } from 'sequelize';
import { ApiError } from '../errors/ApiError';
import type { IoEntityKind } from '../contracts/ioPlacement';

async function available(database: Sequelize, transaction: Transaction) {
  return (await database.query("SELECT name FROM sqlite_master WHERE type='table' AND name='wire_points'", { type: QueryTypes.SELECT, transaction })).length > 0;
}

/** Owner removal never silently destroys physical contacts or explicitly linked instances. */
export async function guardDeviceWiring(database: Sequelize, projectId: number, deviceId: number, transaction: Transaction) {
  if (!await available(database, transaction)) return;
  const [row] = await database.query<{ points: number; memberships: number }>('SELECT (SELECT COUNT(*) FROM wire_points WHERE project_id=:projectId AND device_id=:deviceId) points,(SELECT COUNT(*) FROM wire_circuit_instances m JOIN signal_instances i ON i.project_id=m.project_id AND i.id=m.instance_id WHERE m.project_id=:projectId AND i.device_id=:deviceId) memberships', { replacements: { projectId, deviceId }, type: QueryTypes.SELECT, transaction });
  if (row.points || row.memberships) throw new ApiError(409, 'DEVICE_WIRING_IN_USE', 'Сначала удалите контакты устройства и снимите его экземпляры с цепей проводки', { deviceId, points: row.points, circuitMemberships: row.memberships });
}

export async function guardSignalWiring(database: Sequelize, projectId: number, instanceId: string, transaction: Transaction) {
  if (!await available(database, transaction)) return;
  const [row] = await database.query<{ total: number }>('SELECT COUNT(*) total FROM wire_circuit_instances WHERE project_id=:projectId AND instance_id=:instanceId', { replacements: { projectId, instanceId }, type: QueryTypes.SELECT, transaction });
  if (row.total) throw new ApiError(409, 'SIGNAL_INSTANCE_WIRING_IN_USE', 'Сначала снимите экземпляр сигнала с цепей проводки', { instanceId, circuitMemberships: row.total });
}

export async function guardIoWiring(database: Sequelize, projectId: number, kind: IoEntityKind, id: string, transaction: Transaction) {
  if (!['cabinet', 'module'].includes(kind) || !await available(database, transaction)) return;
  const sql = kind === 'cabinet'
    ? 'SELECT (SELECT COUNT(*) FROM wire_strips WHERE project_id=:projectId AND cabinet_id=:id) strips,(SELECT COUNT(*) FROM wire_points WHERE project_id=:projectId AND cabinet_id=:id) points'
    : 'SELECT 0 strips,COUNT(*) points FROM wire_points p JOIN io_channels c ON c.project_id=p.project_id AND c.id=p.channel_id WHERE p.project_id=:projectId AND c.module_id=:id';
  const [row] = await database.query<{ strips: number; points: number }>(sql, { replacements: { projectId, id }, type: QueryTypes.SELECT, transaction });
  if (row.points || row.strips) throw new ApiError(409, 'IO_WIRING_IN_USE', kind === 'cabinet' ? 'Сначала снимите клеммники со шкафа и удалите принадлежащие ему соединительные точки' : 'Сначала удалите физические контакты каналов модуля', { entityKind: kind, entityId: id, strips: row.strips, points: row.points });
}
