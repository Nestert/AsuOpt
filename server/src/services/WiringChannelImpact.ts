import { Sequelize, Transaction } from 'sequelize';
import { ApiError } from '../errors/ApiError';
import type { WiringChannelImpactDto } from '../contracts/wiring';
import { EngineeringOperations, engineeringHash } from './EngineeringOperations';
import { wiringPreservationConfirmation } from '../contracts/wiring';

type Row = Record<string, unknown>;
const unique = (values: unknown[]) => [...new Set(values.filter((value): value is string => typeof value === 'string'))].sort();
/** Read physical context inside the caller's transaction; it never rewires or opens a nested transaction. */
export class WiringChannelImpact {
  private readonly db: EngineeringOperations;
  constructor(database: Sequelize) { this.db = new EngineeringOperations(database); }
  async snapshot(projectId: number, instanceIds: string[], channelIds: string[], requiresConfirmation: boolean, transaction: Transaction): Promise<WiringChannelImpactDto | null> {
    if (!(await this.db.select("SELECT name FROM sqlite_master WHERE type='table' AND name='wire_points'", {}, transaction)).length) return null;
    const values: Record<string, unknown> = { projectId, instanceIds: unique(instanceIds), channelIds: unique(channelIds) };
    const bounded = async (sql: string, extra: Record<string, unknown> = {}) => {
      // One extra row detects overflow. Never return a successful truncated preview.
      const rows = await this.db.select<Row>(sql + ' LIMIT 5001', { ...values, ...extra }, transaction);
      if (rows.length > 5000) throw new ApiError(422, 'WIRING_IMPACT_TOO_LARGE', 'Слишком много объектов проводки для проверки влияния. Уточните область');
      return rows;
    };
    const channelPoints = channelIds.length ? await bounded('SELECT * FROM wire_points WHERE project_id=:projectId AND channel_id IN (:channelIds) ORDER BY id') : [];
    const channelPointIds = unique(channelPoints.map(row => row.id));
    const channelEdges = channelPointIds.length ? await bounded('SELECT * FROM wire_connections WHERE project_id=:projectId AND (from_point_id IN (:ids) OR to_point_id IN (:ids)) ORDER BY id', { ids: channelPointIds }) : [];
    const edgeIds = unique(channelEdges.map(row => row.id));
    // CROSS JOIN keeps each recursive circuit first; otherwise SQLite may scan all project memberships per circuit.
    // Recursively include all circuits sharing a physical conductor. UNION visits each circuit once even in cycles.
    const seedConditions = [instanceIds.length ? 'EXISTS(SELECT 1 FROM wire_circuit_instances i WHERE i.project_id=:projectId AND i.circuit_id=c.id AND i.instance_id IN (:instanceIds))' : '0', edgeIds.length ? 'EXISTS(SELECT 1 FROM wire_circuit_connections m WHERE m.project_id=:projectId AND m.circuit_id=c.id AND m.connection_id IN (:edgeIds))' : '0'];
    const circuits = await bounded(`WITH RECURSIVE related(id) AS (
      SELECT c.id FROM wire_circuits c WHERE c.project_id=:projectId AND (${seedConditions.join(' OR ')})
      UNION SELECT other.circuit_id FROM related r CROSS JOIN wire_circuit_connections own ON own.project_id=:projectId AND own.circuit_id=r.id CROSS JOIN wire_circuit_connections other ON other.project_id=:projectId AND other.connection_id=own.connection_id LIMIT 5001
    ) SELECT c.* FROM wire_circuits c JOIN related r ON r.id=c.id WHERE c.project_id=:projectId ORDER BY c.id`, { edgeIds });
    const circuitIds = unique(circuits.map(row => row.id));
    const connectionMemberships = circuitIds.length ? await bounded('SELECT * FROM wire_circuit_connections WHERE project_id=:projectId AND circuit_id IN (:ids) ORDER BY circuit_id,connection_id', { ids: circuitIds }) : [];
    const instanceMemberships = circuitIds.length ? await bounded('SELECT * FROM wire_circuit_instances WHERE project_id=:projectId AND circuit_id IN (:ids) ORDER BY circuit_id,instance_id', { ids: circuitIds }) : [];
    const connectionIds = unique([...edgeIds, ...connectionMemberships.map(row => row.connection_id)]);
    const connections = connectionIds.length ? await bounded('SELECT * FROM wire_connections WHERE project_id=:projectId AND id IN (:ids) ORDER BY id', { ids: connectionIds }) : [];
    const pointIds = unique([...channelPointIds, ...connections.flatMap(row => [row.from_point_id, row.to_point_id])]);
    const points = pointIds.length ? await bounded('SELECT * FROM wire_points WHERE project_id=:projectId AND id IN (:ids) ORDER BY id', { ids: pointIds }) : [];
    const coreIds = unique(connections.map(row => row.core_id)), stripIds = unique(points.map(row => row.strip_id));
    const cores = coreIds.length ? await bounded('SELECT * FROM wire_cores WHERE project_id=:projectId AND id IN (:ids) ORDER BY id', { ids: coreIds }) : [];
    const cableIds = unique(cores.map(row => row.cable_id));
    const cables = cableIds.length ? await bounded('SELECT * FROM wire_cables WHERE project_id=:projectId AND id IN (:ids) ORDER BY id', { ids: cableIds }) : [];
    const strips = stripIds.length ? await bounded('SELECT * FROM wire_strips WHERE project_id=:projectId AND id IN (:ids) ORDER BY id', { ids: stripIds }) : [];
    if (!circuits.length && !points.length && !connections.length) return null;
    const raw = { circuits, connections, points, cores, cables, strips, connectionMemberships, instanceMemberships };
    if(Object.values(raw).reduce((sum,rows)=>sum+rows.length,0)>20000)throw new ApiError(422,'WIRING_IMPACT_TOO_LARGE','Слишком много объектов проводки для проверки влияния. Уточните область');
    return { fingerprint: engineeringHash(raw), requiresConfirmation, counts: { circuits: circuits.length, connections: connections.length, points: points.length, cores: cores.length, cables: cables.length, strips: strips.length },
      circuits: circuits.map(row => ({ id: String(row.id), label: String(row.label), kind: row.kind as WiringChannelImpactDto['circuits'][number]['kind'] })), connectionIds, pointIds };
  }
}
export function requireWiringConfirmation(impact: WiringChannelImpactDto | null, confirmation: unknown) {
  if (impact?.requiresConfirmation && confirmation !== wiringPreservationConfirmation) throw new ApiError(409, 'IO_WIRING_CONFIRMATION_REQUIRED', 'Подтвердите сохранение физических соединений. Назначение I/O не перемещает концы проводки');
}
