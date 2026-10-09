import { Sequelize, Transaction } from 'sequelize';
import { ApiError } from '../errors/ApiError';
import { wiringExportSchema, type WiringExportInput, type WiringEntityKind, type WiringExportPreview } from '../contracts/wiring';
import { WiringDatabase, wiringTables } from './WiringDatabase';
import { ProjectDeviceReader } from './ProjectDeviceReader';

/** Full related circuits, unique physical objects, canonical device selection, one read transaction. */
export class WiringExportSnapshot {
  readonly db: WiringDatabase;
  readonly devices: ProjectDeviceReader;
  constructor(database: Sequelize) { this.db = new WiringDatabase(database); this.devices = new ProjectDeviceReader(database); }
  async read(projectId: number, input: WiringExportInput, transaction: Transaction) {
    input = wiringExportSchema.parse(input);
    const selected = await this.devices.exportSnapshot(projectId, input.scope, transaction), all = input.scope.mode === 'all', deviceIds = selected.devices.map(row => row.device.id);
    const values: Record<string, unknown> = { projectId, deviceIds }, ids = (rows: Record<string, unknown>[]) => rows.map(row => String(row.id));
    const records = async (kind: WiringEntityKind, condition: string) => {
      const where = 'project_id=:projectId' + (all ? '' : ' AND (' + condition + ')'), table = wiringTables[kind];
      const [size] = await this.db.select<{ total: number }>(`SELECT COUNT(*) total FROM ${table} t WHERE ${where}`, values, transaction);
      if (size.total > 50000) throw new ApiError(422, 'WIRING_EXPORT_TOO_LARGE', 'Более 50000 объектов одного вида. Уточните область экспорта');
      return this.db.select<Record<string, unknown>>(`SELECT t.* FROM ${table} t WHERE ${where} ORDER BY t.id`, values, transaction);
    };
    const circuits = await records('circuit', deviceIds.length ? `EXISTS(SELECT 1 FROM wire_circuit_instances m JOIN signal_instances i ON i.project_id=m.project_id AND i.id=m.instance_id WHERE m.project_id=t.project_id AND m.circuit_id=t.id AND i.device_id IN (:deviceIds))
      OR EXISTS(SELECT 1 FROM wire_circuit_connections m JOIN wire_connections c ON c.project_id=m.project_id AND c.id=m.connection_id JOIN wire_points p ON p.project_id=c.project_id AND (p.id=c.from_point_id OR p.id=c.to_point_id) WHERE m.project_id=t.project_id AND m.circuit_id=t.id AND p.device_id IN (:deviceIds))` : '0');
    values.circuitIds = ids(circuits);
    const connections = await records('connection', [circuits.length ? 'EXISTS(SELECT 1 FROM wire_circuit_connections m WHERE m.project_id=t.project_id AND m.connection_id=t.id AND m.circuit_id IN (:circuitIds))' : '0', deviceIds.length ? 'EXISTS(SELECT 1 FROM wire_points p WHERE p.project_id=t.project_id AND (p.id=t.from_point_id OR p.id=t.to_point_id) AND p.device_id IN (:deviceIds))' : '0'].join(' OR '));
    values.connectionIds = ids(connections);
    const cables = await records('cable', connections.length ? 'EXISTS(SELECT 1 FROM wire_cores r JOIN wire_connections c ON c.project_id=r.project_id AND c.core_id=r.id WHERE r.project_id=t.project_id AND r.cable_id=t.id AND c.id IN (:connectionIds))' : '0');
    values.cableIds = ids(cables);
    const cores = await records('core', cables.length ? 't.cable_id IN (:cableIds)' : '0');
    const points = await records('point', [connections.length ? 'EXISTS(SELECT 1 FROM wire_connections c WHERE c.project_id=t.project_id AND c.id IN (:connectionIds) AND (c.from_point_id=t.id OR c.to_point_id=t.id))' : '0', deviceIds.length ? 't.device_id IN (:deviceIds)' : '0'].join(' OR '));
    values.pointIds = ids(points);
    const strips = await records('strip', points.length ? 'EXISTS(SELECT 1 FROM wire_points p WHERE p.project_id=t.project_id AND p.strip_id=t.id AND p.id IN (:pointIds))' : '0');
    if (circuits.length) {
      const [links] = await this.db.select<{ connections: number; instances: number }>('SELECT (SELECT COUNT(*) FROM wire_circuit_connections WHERE project_id=:projectId AND circuit_id IN (:circuitIds)) connections,(SELECT COUNT(*) FROM wire_circuit_instances WHERE project_id=:projectId AND circuit_id IN (:circuitIds)) instances', values, transaction);
      if (links.connections > 50000 || links.instances > 50000) throw new ApiError(422, 'WIRING_EXPORT_TOO_LARGE', 'Более 50000 связей соединений или экземпляров с цепями. Уточните область экспорта');
    }
    const memberships = circuits.length ? await this.db.select<{ circuit_id: string; connection_id: string }>('SELECT circuit_id,connection_id FROM wire_circuit_connections WHERE project_id=:projectId AND circuit_id IN (:circuitIds) ORDER BY circuit_id,connection_id', values, transaction) : [];
    const instances = circuits.length ? await this.db.select<{ circuitId: string; id: string; deviceId: number; designation: string; name: string | null; nature: string }>('SELECT m.circuit_id circuitId,i.id,i.device_id deviceId,r.posDesignation designation,i.name,i.nature FROM wire_circuit_instances m JOIN signal_instances i ON i.project_id=m.project_id AND i.id=m.instance_id JOIN device_references r ON r.project_id=i.project_id AND r.id=i.device_id WHERE m.project_id=:projectId AND m.circuit_id IN (:circuitIds) ORDER BY m.circuit_id,i.id', values, transaction) : [];
    return { projectId, selected, all, cables, cores, strips, points, connections, circuits, memberships, instances };
  }
  async preview(projectId: number, input: WiringExportInput): Promise<WiringExportPreview> {
    input = wiringExportSchema.parse(input);
    return this.db.read(projectId, async transaction => {
      const data = await this.read(projectId, input, transaction);
      return { project: data.selected.project, scope: data.selected.scope, devices: data.selected.devices.length, cables: data.cables.length, cores: data.cores.length, strips: data.strips.length, points: data.points.length, connections: data.connections.length, circuits: data.circuits.length, incompleteConnections: data.connections.filter(row => row.from_point_id == null || row.to_point_id == null).length, sharedConnections: data.connections.filter(row => row.sharing_kind === 'shared').length, equipmentScope: data.all ? 'project' : 'related' };
    });
  }
}
export type WiringExportData = Awaited<ReturnType<WiringExportSnapshot['read']>>;
