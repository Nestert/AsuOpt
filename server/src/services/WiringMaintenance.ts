import { Sequelize, Transaction } from 'sequelize';
import { ApiError } from '../errors/ApiError';
import { WiringDatabase, wiringTables } from './WiringDatabase';
type Row = Record<string, unknown>;
export const wiringMaintenanceTables = [...Object.values(wiringTables), 'wire_circuit_connections', 'wire_circuit_instances'];

/** Uses the caller's project maintenance snapshot, transaction, confirmation and receipt. */
export class WiringMaintenance {
  readonly db: WiringDatabase;
  constructor(database: Sequelize) { this.db = new WiringDatabase(database); }
  async snapshot(projectId: number, transaction: Transaction, includeHistory = false) {
    const available = await this.db.select("SELECT name FROM sqlite_master WHERE type='table' AND name='wire_cables'", {}, transaction);
    if (!available.length) return null;
    const data: Record<string, Row[]> = {};
    for (const table of [...wiringMaintenanceTables, ...(includeHistory ? ['wire_audit_events'] : [])]) data[table] = await this.db.select<Row>(`SELECT * FROM ${table} WHERE project_id=:projectId ORDER BY rowid`, { projectId }, transaction);
    return data;
  }
  async requireCapability(transaction: Transaction) {
    if (!(await this.db.select('SELECT version FROM schema_migrations WHERE version=20', {}, transaction)).length) throw new ApiError(503, 'MIGRATION_REQUIRED', 'Для очистки проводки требуется офлайн-миграция 020');
  }
  guard(scope: 'project_devices' | 'project_assignments', data: Record<string, Row[]> | null) {
    if (!data) return;
    const contacts = scope === 'project_devices' ? data.wire_points.filter(row => row.device_id != null).length : 0, memberships = data.wire_circuit_instances.length;
    if (contacts || memberships) throw new ApiError(409, 'PROJECT_WIRING_IN_USE', 'Сначала удалите контакты устройств и снимите экземпляры с цепей, либо отдельно очистите проводку проекта', { deviceContacts: contacts, circuitMemberships: memberships });
  }
  async clear(projectId: number, data: Record<string, Row[]>, actorId: number, operationId: string, transaction: Transaction, keepHistory: boolean) {
    if (keepHistory) {
      const connections = new Map<string, string[]>(), instances = new Map<string, string[]>();
      for (const [table, field, map] of [['wire_circuit_connections', 'connection_id', connections], ['wire_circuit_instances', 'instance_id', instances]] as const) for (const row of data[table]) { const id = String(row.circuit_id), ids = map.get(id) ?? []; ids.push(String(row[field])); map.set(id, ids); }
      for (const [kind, table] of Object.entries(wiringTables) as Array<[keyof typeof wiringTables, string]>) for (const row of data[table]) {
        const before = kind === 'circuit' ? { ...row, connectionIds: connections.get(String(row.id)) ?? [], instanceIds: instances.get(String(row.id)) ?? [] } : row;
        await this.db.audit(projectId, kind, String(row.id), 'maintenanceDelete', actorId, before, null, transaction, operationId);
      }
    }
    for (const table of ['wire_circuit_connections', 'wire_circuit_instances', 'wire_circuits', 'wire_connections', 'wire_points', 'wire_strips', 'wire_cores', 'wire_cables', ...(keepHistory ? [] : ['wire_audit_events'])]) await this.db.execute(`DELETE FROM ${table} WHERE project_id=:projectId`, { projectId }, transaction);
  }
}
