import { ApiError } from '../errors/ApiError';
import { Sequelize, Transaction } from 'sequelize';
import { cableListSchema, cableCoreListSchema, terminalStripListSchema, wiringPointListSchema, wireConnectionListSchema, wiringCircuitListSchema } from '../contracts/wiring';
import { ioLike } from './IoPlacementDatabase';
import type { CableDto, CableCoreDto, TerminalStripDto, WiringPointDto, WireConnectionDto, WiringCircuitDto, WiringEntityKind, WiringStamp } from '../contracts/wiring';
import { WiringDatabase, wiringTables } from './WiringDatabase';

export type WiringDtos = { cable: CableDto; core: CableCoreDto; strip: TerminalStripDto; point: WiringPointDto; connection: WireConnectionDto; circuit: WiringCircuitDto };
const nullableText = (value: unknown): string | null => value == null ? null : String(value);
const nullableNumber = (value: unknown): number | null => value == null ? null : Number(value);
const stamp = (row: Record<string, unknown>): WiringStamp => ({ id: String(row.id), projectId: Number(row.project_id), createdBy: nullableNumber(row.created_by), createdAt: String(row.created_at), updatedAt: String(row.updated_at) });

export class WiringReader {
  readonly db: WiringDatabase;
  constructor(database: Sequelize) { this.db = new WiringDatabase(database); }
  get<K extends WiringEntityKind>(projectId: number, kind: K, id: string): Promise<WiringDtos[K]> {
    return this.db.read(projectId, transaction => this.dto(projectId, kind, id, transaction));
  }

  async list<K extends WiringEntityKind>(projectId: number, kind: K, input: unknown, cableId?: string) {
    const schemas = { cable: cableListSchema, core: cableCoreListSchema, strip: terminalStripListSchema, point: wiringPointListSchema, connection: wireConnectionListSchema, circuit: wiringCircuitListSchema }, query = schemas[kind].parse(input);
    return this.db.read(projectId, async transaction => {
      const values: Record<string, unknown> = { ...query, projectId, q: ioLike(query.q) }, display = kind === 'connection' ? "CASE WHEN t.kind='core' THEN (SELECT a.label || ' / ' || r.label FROM wire_cores r JOIN wire_cables a ON a.project_id=r.project_id AND a.id=r.cable_id WHERE r.project_id=t.project_id AND r.id=t.core_id) ELSE COALESCE(t.label,'') END" : "COALESCE(t.label,'')", clauses = ["t.project_id=:projectId", display + " LIKE :q ESCAPE '!'"];
      if (kind === 'core') { if (!cableId) throw new ApiError(400, 'WIRING_CABLE_REQUIRED', 'Укажите кабель'); await this.db.row(projectId, 'cable', cableId, transaction); values.cableId = cableId; clauses.push('t.cable_id=:cableId'); }
      for (const [key, column] of Object.entries({ kind: 'kind', cabinetId: 'cabinet_id', deviceId: 'device_id', channelId: 'channel_id', stripId: 'strip_id' })) {
        if (query[key as keyof typeof query] !== undefined && ((kind === 'point') || (kind === 'strip' && key === 'cabinetId') || (kind === 'circuit' && key === 'kind'))) clauses.push('t.' + column + '=:' + key);
      }
      if (kind === 'connection') {
        if ('cableId' in query && query.cableId) clauses.push('EXISTS(SELECT 1 FROM wire_cores r WHERE r.project_id=t.project_id AND r.id=t.core_id AND r.cable_id=:cableId)');
        if ('pointId' in query && query.pointId) clauses.push('(t.from_point_id=:pointId OR t.to_point_id=:pointId)');
        if ('circuitId' in query && query.circuitId) clauses.push('EXISTS(SELECT 1 FROM wire_circuit_connections m WHERE m.project_id=t.project_id AND m.connection_id=t.id AND m.circuit_id=:circuitId)');
      }
      if (kind === 'circuit') {
        if ('instanceId' in query && query.instanceId) clauses.push('EXISTS(SELECT 1 FROM wire_circuit_instances m WHERE m.project_id=t.project_id AND m.circuit_id=t.id AND m.instance_id=:instanceId)');
        if ('deviceId' in query && query.deviceId) clauses.push(`(EXISTS(SELECT 1 FROM wire_circuit_instances m JOIN signal_instances i ON i.project_id=m.project_id AND i.id=m.instance_id WHERE m.project_id=t.project_id AND m.circuit_id=t.id AND i.device_id=:deviceId)
          OR EXISTS(SELECT 1 FROM wire_circuit_connections m JOIN wire_connections c ON c.project_id=m.project_id AND c.id=m.connection_id JOIN wire_points p ON p.project_id=c.project_id AND (p.id=c.from_point_id OR p.id=c.to_point_id) WHERE m.project_id=t.project_id AND m.circuit_id=t.id AND p.device_id=:deviceId))`);
      }
      if (kind === 'cable' && 'deviceId' in query && query.deviceId) clauses.push(`EXISTS(SELECT 1 FROM wire_cores r JOIN wire_connections c ON c.project_id=r.project_id AND c.core_id=r.id WHERE r.project_id=t.project_id AND r.cable_id=t.id AND (
        EXISTS(SELECT 1 FROM wire_points p WHERE p.project_id=c.project_id AND (p.id=c.from_point_id OR p.id=c.to_point_id) AND p.device_id=:deviceId)
        OR EXISTS(SELECT 1 FROM wire_circuit_connections m JOIN wire_circuit_instances n ON n.project_id=m.project_id AND n.circuit_id=m.circuit_id JOIN signal_instances i ON i.project_id=n.project_id AND i.id=n.instance_id WHERE m.project_id=c.project_id AND m.connection_id=c.id AND i.device_id=:deviceId)))`);
      const from = 'FROM ' + wiringTables[kind] + ' t WHERE ' + clauses.join(' AND '), [total] = await this.db.select<{ total: number }>('SELECT COUNT(*) total ' + from, values, transaction);
      const rows = await this.db.select<{ id: string }>("SELECT t.id " + from + " ORDER BY " + display + ",t.id LIMIT :limit OFFSET :offset", values, transaction);
      const items: WiringDtos[K][] = [];
      for (const row of rows) items.push(await this.dto(projectId, kind, row.id, transaction));
      return { items, total: total.total, limit: query.limit, offset: query.offset };
    });
  }
  async dto<K extends WiringEntityKind>(projectId: number, kind: K, id: string, transaction: Transaction): Promise<WiringDtos[K]> {
    const row = await this.db.row(projectId, kind, id, transaction), base = stamp(row), description = nullableText(row.description);
    let result: WiringDtos[WiringEntityKind];
    const count = async (sql: string) => Number((await this.db.select<{ total: number }>(sql, { projectId, id }, transaction))[0].total);
    if (kind === 'cable') {
      const joins = 'FROM wire_connections c JOIN wire_cores r ON r.project_id=c.project_id AND r.id=c.core_id WHERE r.project_id=:projectId AND r.cable_id=:id';
      result = { ...base, label: String(row.label), manufacturer: nullableText(row.manufacturer), article: nullableText(row.article), description, lengthM: nullableNumber(row.length_m), lengthSource: nullableText(row.length_source),
        cores: await count('SELECT COUNT(*) total FROM wire_cores WHERE project_id=:projectId AND cable_id=:id'), connections: await count('SELECT COUNT(*) total ' + joins), incompleteConnections: await count('SELECT COUNT(*) total ' + joins + ' AND (c.from_point_id IS NULL OR c.to_point_id IS NULL)') };
    } else if (kind === 'core') {
      const cable = await this.db.row(projectId, 'cable', String(row.cable_id), transaction);
      const [connection] = await this.db.select<{ id: string }>('SELECT id FROM wire_connections WHERE project_id=:projectId AND core_id=:id', { projectId, id }, transaction);
      result = { ...base, label: String(row.label), kind: row.kind as CableCoreDto['kind'], color: nullableText(row.color), sectionMm2: nullableNumber(row.section_mm2), description, cableId: String(row.cable_id), cableLabel: String(cable.label), connectionId: connection?.id ?? null };
    } else if (kind === 'strip') {
      const [cabinet] = row.cabinet_id == null ? [] : await this.db.select<{ name: string }>('SELECT name FROM io_cabinets WHERE project_id=:projectId AND id=:cabinetId', { projectId, cabinetId: row.cabinet_id }, transaction);
      result = { ...base, label: String(row.label), cabinetId: nullableText(row.cabinet_id), location: nullableText(row.location), description, cabinetName: cabinet?.name ?? null, points: await count('SELECT COUNT(*) total FROM wire_points WHERE project_id=:projectId AND strip_id=:id') };
    } else if (kind === 'point') {
      const shared = { ...base, label: String(row.label), description, connectionEnds: await count('SELECT COALESCE(SUM(COALESCE(from_point_id=:id,0)+COALESCE(to_point_id=:id,0)),0) total FROM wire_connections WHERE project_id=:projectId') };
      if (row.kind === 'device') {
        const [owner] = await this.db.select<{ label: string }>('SELECT posDesignation label FROM device_references WHERE project_id=:projectId AND id=:ownerId', { projectId, ownerId: row.device_id }, transaction);
        result = { ...shared, kind: 'device', deviceId: Number(row.device_id), ownerLabel: owner?.label ?? null };
      } else if (row.kind === 'channel') {
        const [owner] = await this.db.select<{ label: string }>('SELECT m.name || \' / \' || c.label label FROM io_channels c JOIN io_modules m ON m.project_id=c.project_id AND m.id=c.module_id WHERE c.project_id=:projectId AND c.id=:ownerId', { projectId, ownerId: row.channel_id }, transaction);
        result = { ...shared, kind: 'channel', channelId: String(row.channel_id), ownerLabel: owner?.label ?? null };
      } else if (row.kind === 'terminal') {
        const owner = await this.db.row(projectId, 'strip', String(row.strip_id), transaction);
        result = { ...shared, kind: 'terminal', stripId: String(row.strip_id), ownerLabel: String(owner.label) };
      } else {
        const [owner] = row.cabinet_id == null ? [] : await this.db.select<{ label: string }>('SELECT name label FROM io_cabinets WHERE project_id=:projectId AND id=:ownerId', { projectId, ownerId: row.cabinet_id }, transaction);
        result = { ...shared, kind: 'junction', cabinetId: nullableText(row.cabinet_id), ownerLabel: owner?.label ?? null };
      }
    } else if (kind === 'connection') {
      const core = row.core_id == null ? null : await this.dto(projectId, 'core', String(row.core_id), transaction);
      const shared = { ...base, description, fromPointId: nullableText(row.from_point_id), toPointId: nullableText(row.to_point_id),
        from: row.from_point_id == null ? null : await this.dto(projectId, 'point', String(row.from_point_id), transaction), to: row.to_point_id == null ? null : await this.dto(projectId, 'point', String(row.to_point_id), transaction),
        sharing: row.sharing_kind === 'shared' ? { kind: 'shared' as const, reason: String(row.sharing_reason) } : { kind: 'exclusive' as const }, cableId: core?.cableId ?? null, cableLabel: core?.cableLabel ?? null, coreLabel: core?.label ?? null,
        circuits: await count('SELECT COUNT(*) total FROM wire_circuit_connections WHERE project_id=:projectId AND connection_id=:id') };
      result = row.kind === 'core' ? { ...shared, kind: 'core', coreId: String(row.core_id) } : { ...shared, kind: 'jumper', label: nullableText(row.label), article: nullableText(row.article), sectionMm2: nullableNumber(row.section_mm2) };
    } else {
      const links = await this.db.select<{ connection_id: string }>('SELECT connection_id FROM wire_circuit_connections WHERE project_id=:projectId AND circuit_id=:id ORDER BY connection_id', { projectId, id }, transaction);
      const instances = await this.db.select<{ instance_id: string }>('SELECT instance_id FROM wire_circuit_instances WHERE project_id=:projectId AND circuit_id=:id ORDER BY instance_id', { projectId, id }, transaction);
      result = { ...base, label: String(row.label), kind: row.kind as WiringCircuitDto['kind'], description, connectionIds: links.map(link => link.connection_id), instanceIds: instances.map(link => link.instance_id), incompleteConnections: await count('SELECT COUNT(*) total FROM wire_circuit_connections m JOIN wire_connections c ON c.project_id=m.project_id AND c.id=m.connection_id WHERE m.project_id=:projectId AND m.circuit_id=:id AND (c.from_point_id IS NULL OR c.to_point_id IS NULL)') };
    }
    return result as WiringDtos[K];
  }
}
