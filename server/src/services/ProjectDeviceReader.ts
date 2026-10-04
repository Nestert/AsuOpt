import type { SignalInstanceDto } from '../contracts/signalInstances';
import { signalInstanceProjection } from './signalInstanceSql';
import { QueryTypes, Sequelize, Transaction } from 'sequelize';
import { ApiError } from '../errors/ApiError';
import { DeviceDTO, SignalCounts } from '../contracts/devices';
import { ExportScope, exportScopeSchema } from '../contracts/exports';
import { deviceSelection, facetExpressions } from './deviceSelection';
import { deviceFacetFieldSchema, DeviceFacet, DeviceFacetGroup, EngineeringCondition } from '../contracts/deviceFilters';

export interface DeviceListOptions {
  limit: number;
  offset: number;
  sort: 'posDesignation' | 'deviceType' | 'description' | 'systemCode' | 'createdAt' | 'updatedAt';
  order: 'ASC' | 'DESC';
  q?: string;
  deviceType?: string;
  dataCategory?: 'kip' | 'zra' | 'unknown';
  systemCode?: string;
  noSystem?: boolean;
  parentDeviceReferenceId?: number;
  conditions?: EngineeringCondition[];
  hasSignals?: boolean;
  hasDocuments?: boolean;
  facet?: DeviceFacet;
}

export type { SignalCounts } from '../contracts/devices';
const emptyCounts = (): SignalCounts => ({ AI: 0, AO: 0, DI: 0, DO: 0 });
interface DeviceRow extends Record<string, unknown> { id: number; project_id: number }

/** Read side of v2. Every operation uses the canonical ID and a mandatory project.
 * Mutations are implemented by ProjectDeviceWriter on schema version 007.
 */
export class ProjectDeviceReader {
  constructor(private readonly database: Sequelize) {}

  private async ensureReady(projectId: number, transaction: Transaction): Promise<void> {
    const tables = await this.database.query(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='schema_migrations'", { type: QueryTypes.SELECT, transaction }
    );
    if (!tables.length) throw new ApiError(503, 'MIGRATION_REQUIRED', 'API v2 требует миграции модели устройств');
    const applied = await this.database.query('SELECT version FROM schema_migrations WHERE version=6', { type: QueryTypes.SELECT, transaction });
    if (!applied.length) throw new ApiError(503, 'MIGRATION_REQUIRED', 'API v2 требует миграции модели устройств');
    const projects = await this.database.query('SELECT id FROM projects WHERE id=:projectId', {
      replacements: { projectId }, type: QueryTypes.SELECT, transaction,
    });
    if (!projects.length) throw new ApiError(404, 'PROJECT_NOT_FOUND', 'Проект не найден');
  }

  private dto(row: DeviceRow, signalCounts: SignalCounts) {
    const { project_id, ...fields } = row;
    return { ...fields, projectId: project_id, signalCounts } as unknown as DeviceDTO;
  }

  // Shared calculation used by lists, device cards and project summaries.
  private async counts(projectId: number, transaction: Transaction, deviceIds?: number[]): Promise<Map<number, SignalCounts>> {
    const result = new Map<number, SignalCounts>();
    if (deviceIds?.length === 0) return result;
    const rows = await this.database.query<{ deviceReferenceId: number; type: keyof SignalCounts; total: number }>(`
      SELECT a.deviceReferenceId, s.type, SUM(a.count) AS total FROM device_signals a
      JOIN device_references r ON r.id=a.deviceReferenceId AND r.project_id=a.project_id
      JOIN signals s ON s.id=a.signalId WHERE r.project_id=:projectId
      ${deviceIds ? 'AND r.id IN (:deviceIds)' : ''} GROUP BY a.deviceReferenceId, s.type`, {
      replacements: { projectId, deviceIds }, type: QueryTypes.SELECT, transaction,
    });
    for (const row of rows) {
      const values = result.get(row.deviceReferenceId) ?? emptyCounts();
      if (Object.prototype.hasOwnProperty.call(values, row.type)) values[row.type] = Number(row.total);
      result.set(row.deviceReferenceId, values);
    }
    return result;
  }

  async list(projectId: number, options: DeviceListOptions) {
    return this.database.transaction(async (transaction) => {
      await this.ensureReady(projectId, transaction);
      const selection=deviceSelection(projectId,options);
      const where=selection.where,replacements={...selection.replacements,limit:options.limit,offset:options.offset};
      const [total] = await this.database.query<{ total: number }>(`SELECT COUNT(*) AS total FROM device_references r WHERE ${where}`, {
        replacements, type: QueryTypes.SELECT, transaction,
      });
      // Sort names are validated again here because the service also has callers
      // other than HTTP. All user values remain bound SQL parameters.
      const sorts = ['posDesignation', 'deviceType', 'description', 'systemCode', 'createdAt', 'updatedAt'];
      if (!sorts.includes(options.sort) || !['ASC', 'DESC'].includes(options.order)) throw new ApiError(400, 'INVALID_SORT', 'Недопустимая сортировка');
      const rows = await this.database.query<DeviceRow>(`SELECT r.* FROM device_references r WHERE ${where}
        ORDER BY r.${options.sort} ${options.order}, r.id ASC LIMIT :limit OFFSET :offset`, {
        replacements, type: QueryTypes.SELECT, transaction,
      });
      const counts = await this.counts(projectId, transaction, rows.map((row) => row.id));
      const ids = rows.map(row => row.id);
      const parameters = new Map<number, { kip: Record<string, unknown> | null; zra: Record<string, unknown> | null }>();
      if (ids.length) for (const table of ['kips', 'zras'] as const) {
        const data = await this.database.query<Record<string, unknown>>(`SELECT p.* FROM ${table} p JOIN device_references r ON r.id=p.deviceReferenceId WHERE r.project_id=:projectId AND r.id IN (:ids)`, { replacements: { projectId, ids }, transaction, type: QueryTypes.SELECT });
        for (const parameter of data) {
          const id = Number(parameter.deviceReferenceId), entry = parameters.get(id) ?? { kip: null, zra: null };
          entry[table === 'kips' ? 'kip' : 'zra'] = parameter; parameters.set(id, entry);
        }
      }
      return { items: rows.map((row) => ({ ...this.dto(row, counts.get(row.id) ?? emptyCounts()), parameters: parameters.get(row.id) ?? { kip: null, zra: null } })), total: total.total, limit: options.limit, offset: options.offset };
    });
  }

  /** Export reads one SQLite snapshot; no client-supplied device fields are used. */
  async exportSnapshot(projectId:number,input:ExportScope,externalTransaction?:Transaction) {
    const scope=exportScopeSchema.parse(input);
    const read = async (transaction:Transaction)=>{
      await this.ensureReady(projectId,transaction);
      const [project]=await this.database.query<{id:number;name:string;code:string}>('SELECT id,name,code FROM projects WHERE id=:projectId',{replacements:{projectId},transaction,type:QueryTypes.SELECT});
      const filter=scope.mode==='filter'?scope.filter:{sort:'posDesignation' as const,order:'ASC' as const};
      const selection=deviceSelection(projectId,filter);
      const replacements={...selection.replacements,...(scope.mode==='selected'?{deviceIds:scope.deviceIds}:{})};
      const where=selection.where+(scope.mode==='selected'?' AND r.id IN (:deviceIds)':'');
      const rows=await this.database.query<DeviceRow>(`SELECT r.*,parent.posDesignation AS exportParentDesignation FROM device_references r LEFT JOIN device_references parent ON parent.id=r.parentDeviceReferenceId AND parent.project_id=r.project_id WHERE ${where} ORDER BY r.${filter.sort} ${filter.order},r.id ASC`,{replacements,transaction,type:QueryTypes.SELECT});
      if(scope.mode==='selected'&&rows.length!==scope.deviceIds.length)throw new ApiError(404,'EXPORT_DEVICE_NOT_FOUND','Некоторые позиции отсутствуют в выбранном проекте; обновите выбор');
      const counts=await this.counts(projectId,transaction,rows.map(row=>row.id));
      const total=emptyCounts();for(const values of counts.values())for(const type of Object.keys(total) as Array<keyof SignalCounts>)total[type]+=values[type];
      const kips=await this.database.query<Record<string,unknown>>(`SELECT p.* FROM kips p JOIN device_references r ON r.id=p.deviceReferenceId WHERE ${where}`,{replacements,transaction,type:QueryTypes.SELECT});
      const zras=await this.database.query<Record<string,unknown>>(`SELECT p.* FROM zras p JOIN device_references r ON r.id=p.deviceReferenceId WHERE ${where}`,{replacements,transaction,type:QueryTypes.SELECT});
      const assignments=await this.database.query<ExportAssignment>(`SELECT a.id,a.deviceReferenceId AS deviceId,a.signalId,a.count,s.type,s.name,s.category,s.connectionType,s.voltage,s.description FROM device_signals a JOIN device_references r ON r.id=a.deviceReferenceId AND r.project_id=a.project_id JOIN signals s ON s.id=a.signalId WHERE ${where} ORDER BY r.${filter.sort} ${filter.order},r.id ASC,s.type,s.name,a.id`,{replacements,transaction,type:QueryTypes.SELECT});
      const detailedTable=(await this.database.query("SELECT name FROM sqlite_master WHERE type='table' AND name='signal_instances'",{transaction,type:QueryTypes.SELECT})).length>0;
      const signalInstances=detailedTable?await this.database.query<SignalInstanceDto>(`SELECT ${signalInstanceProjection} FROM signal_instances i JOIN device_references r ON r.id=i.device_id AND r.project_id=i.project_id JOIN signals s ON s.id=i.signal_id WHERE ${where} ORDER BY r.${filter.sort} ${filter.order},r.id,i.created_at,i.id`,{replacements,transaction,type:QueryTypes.SELECT}):[];
      const kipById=new Map(kips.map(row=>[Number(row.deviceReferenceId),row])),zraById=new Map(zras.map(row=>[Number(row.deviceReferenceId),row]));
      return{project,scope,signalCounts:total,assignments,signalInstances,devices:rows.map(row=>{const {exportParentDesignation,...device}=row;return{device:this.dto(device as DeviceRow,counts.get(row.id)??emptyCounts()) as unknown as DeviceDTO,parentDesignation:exportParentDesignation as string|null,kip:kipById.get(row.id)??null,zra:zraById.get(row.id)??null};})};
    };
    return externalTransaction ? read(externalTransaction) : this.database.transaction(read);
  }

  async groups(projectId: number) {
    return this.database.transaction(async (transaction) => {
      await this.ensureReady(projectId, transaction);
      return this.database.query<{ systemCode: string | null; deviceType: string; count: number }>(`
        SELECT CASE WHEN systemCode IS NULL OR TRIM(systemCode)='' THEN NULL ELSE systemCode END AS systemCode,
        deviceType, COUNT(*) AS count FROM device_references WHERE project_id=:projectId
        GROUP BY CASE WHEN systemCode IS NULL OR TRIM(systemCode)='' THEN NULL ELSE systemCode END, deviceType
        ORDER BY systemCode, deviceType`, { replacements: { projectId }, transaction, type: QueryTypes.SELECT });
    });
  }

  async facets(projectId: number, fieldInput: unknown): Promise<DeviceFacetGroup[]> {
    const field = deviceFacetFieldSchema.parse(fieldInput);
    return this.database.transaction(async transaction => {
      await this.ensureReady(projectId, transaction);
      const rows = await this.database.query<{ value: string | null; count: number }>(`SELECT ${facetExpressions[field]} AS value,COUNT(*) AS count FROM device_references r WHERE r.project_id=:projectId GROUP BY value ORDER BY value`, { replacements: { projectId }, transaction, type: QueryTypes.SELECT });
      return rows.map(row => ({ ...row, field }));
    });
  }

  async detail(projectId: number, deviceId: number) {
    return this.database.transaction(async (transaction) => {
      await this.ensureReady(projectId, transaction);
      const replacements = { projectId, deviceId };
      const [device] = await this.database.query<DeviceRow>(
        'SELECT * FROM device_references WHERE id=:deviceId AND project_id=:projectId', { replacements, type: QueryTypes.SELECT, transaction }
      );
      if (!device) throw new ApiError(404, 'DEVICE_NOT_FOUND', 'Устройство не найдено в выбранном проекте');
      const [kip] = await this.database.query('SELECT * FROM kips WHERE deviceReferenceId=:deviceId', { replacements, type: QueryTypes.SELECT, transaction });
      const [zra] = await this.database.query('SELECT * FROM zras WHERE deviceReferenceId=:deviceId', { replacements, type: QueryTypes.SELECT, transaction });
      const signals = await this.database.query(`SELECT a.id, a.deviceReferenceId AS deviceId, a.signalId, a.count, s.type, s.name
        FROM device_signals a JOIN signals s ON s.id=a.signalId
        WHERE a.deviceReferenceId=:deviceId AND a.project_id=:projectId ORDER BY s.type,s.name,a.id`, {
        replacements, type: QueryTypes.SELECT, transaction,
      });
      const counts = await this.counts(projectId, transaction, [deviceId]);
      const linksAvailable=(await this.database.query("SELECT name FROM sqlite_master WHERE type='table' AND name='device_document_links'",{transaction,type:QueryTypes.SELECT})).length>0;
      const [linked]=linksAvailable?await this.database.query<{total:number}>('SELECT COUNT(*) AS total FROM device_document_links WHERE project_id=:projectId AND device_id=:deviceId',{replacements,transaction,type:QueryTypes.SELECT}):[];
      return { ...(linked?{documentLinkCount:linked.total}:{}), device: this.dto(device, counts.get(deviceId) ?? emptyCounts()), kip: kip ?? null, zra: zra ?? null, signals };
    });
  }

  async summary(projectId: number): Promise<SignalCounts> {
    return this.database.transaction(async (transaction) => {
      await this.ensureReady(projectId, transaction);
      const counts = await this.counts(projectId, transaction);
      const total = emptyCounts();
      for (const values of counts.values()) for (const type of Object.keys(total) as Array<keyof SignalCounts>) total[type] += values[type];
      return total;
    });
  }
}

export interface ExportAssignment {id:number;deviceId:number;signalId:number;count:number;type:keyof SignalCounts;name:string;category:string|null;connectionType:string|null;voltage:string|null;description:string|null}
export type ProjectExportSnapshot=Awaited<ReturnType<ProjectDeviceReader['exportSnapshot']>>;
