import { QueryTypes, Sequelize, Transaction } from 'sequelize';
import { ApiError } from '../errors/ApiError';
import { SignalDefinitionPatch, type SignalDefinitionDTO } from '../contracts/devices';
import { ProjectAccess, visibleProject } from './ProjectAccess';
import { quoteIdentifier } from '../migrations/sqliteTable';

export interface SignalListOptions {
  limit: number; offset: number; sort: 'type' | 'name' | 'createdAt' | 'updatedAt' | 'totalCount'; order: 'ASC' | 'DESC';
  q?: string; type?: string; projectId?: number; assignedOnly?: boolean; accessUserId?: number;
}
const totalCount = (scope: string) => `COALESCE((SELECT SUM(a.count) FROM device_signals a
  JOIN device_references r ON r.id=a.deviceReferenceId AND r.project_id=a.project_id WHERE a.signalId=s.id ${scope}),0)`;
const visibleCounts = (accessUserId?: number) => accessUserId === undefined ? '' : 'AND ' + visibleProject('r.project_id');

/** The catalog is global; project counts always come from canonical assignments. */
export class CanonicalSignalCatalog {
  constructor(private readonly database: Sequelize) {}
  async detail(id:number, accessUserId?: number):Promise<SignalDefinitionDTO> {
    return this.database.transaction(async transaction=>{
      await this.ensureReady(transaction);
      const [row]=await this.database.query<SignalDefinitionDTO>(`SELECT s.*,${totalCount(visibleCounts(accessUserId))} AS totalCount FROM signals s WHERE s.id=:id`,{replacements:{id,accessUserId},type:QueryTypes.SELECT,transaction});
      if(!row)throw new ApiError(404,'SIGNAL_NOT_FOUND','Сигнал не найден');
      return row;
    });
  }
  async list(options: SignalListOptions) {
    return this.database.transaction(async (transaction) => {
      await this.ensureReady(transaction);
      const { projectId, accessUserId } = options;
      if (options.assignedOnly && projectId === undefined) throw new ApiError(400, 'PROJECT_REQUIRED', 'Для проектного списка укажите projectId');
      if (accessUserId !== undefined && projectId !== undefined) await new ProjectAccess(this.database).require(projectId, accessUserId, 'read', transaction);
      else if (projectId !== undefined) {
        const project = await this.database.query('SELECT id FROM projects WHERE id=:projectId', { replacements: { projectId }, type: QueryTypes.SELECT, transaction });
        if (!project.length) throw new ApiError(404, 'PROJECT_NOT_FOUND', 'Проект не найден');
      }
      const totals = totalCount(projectId === undefined ? visibleCounts(accessUserId) : 'AND r.project_id=:projectId');
      const conditions: string[] = [];
      const replacements: Record<string, unknown> = { projectId, accessUserId, limit: options.limit, offset: options.offset };
      if (options.type) { conditions.push('s.type=:type'); replacements.type = options.type; }
      if (options.q) {
        replacements.q = `%${options.q.replace(/[!%_]/g, (char) => `!${char}`)}%`;
        const columns = await this.columns(transaction);
        conditions.push(`(${['name','description','category','connectionType','voltage'].filter((field) => columns.has(field)).map((field) => `s.${quoteIdentifier(field)} LIKE :q ESCAPE '!'`).join(' OR ')})`);
      }
      if (options.assignedOnly) conditions.push('EXISTS(SELECT 1 FROM device_signals a WHERE a.signalId=s.id AND a.project_id=:projectId)');
      const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      const [count] = await this.database.query<{ total: number }>(`SELECT COUNT(*) AS total FROM signals s ${where}`, { replacements, type: QueryTypes.SELECT, transaction });
      if (!['type', 'name', 'createdAt', 'updatedAt', 'totalCount'].includes(options.sort) || !['ASC','DESC'].includes(options.order)) throw new ApiError(400, 'INVALID_SORT', 'Недопустимая сортировка');
      const rows = await this.database.query<Record<string, unknown>>(`SELECT s.*, ${totals} AS computedCount FROM signals s ${where}
        ORDER BY ${options.sort === 'totalCount' ? 'computedCount' : `s.${quoteIdentifier(options.sort)}`} ${options.order},s.id ASC LIMIT :limit OFFSET :offset`, { replacements, type: QueryTypes.SELECT, transaction });
      return { items: rows.map(({ computedCount, ...signal }) => ({ ...signal, totalCount: computedCount })), total: count.total, limit: options.limit, offset: options.offset };
    });
  }
  private async ensureReady(transaction: Transaction) {
    const tables = await this.database.query("SELECT name FROM sqlite_master WHERE type='table' AND name='schema_migrations'", { type: QueryTypes.SELECT, transaction });
    const applied = tables.length ? await this.database.query('SELECT version FROM schema_migrations WHERE version=7', { type: QueryTypes.SELECT, transaction }) : [];
    if (!applied.length) throw new ApiError(503, 'MIGRATION_REQUIRED', 'Для справочника API v2 требуется миграция 007');
  }
  private async columns(transaction: Transaction) {
    const rows = await this.database.query<{ name: string }>('PRAGMA table_info(signals)', { type: QueryTypes.SELECT, transaction });
    return new Set(rows.map((row) => row.name));
  }
  async save(input: SignalDefinitionPatch, id?: number, accessUserId?: number) {
    return this.database.transaction({ type: Transaction.TYPES.IMMEDIATE }, async (transaction) => {
      await this.ensureReady(transaction);
      if (id !== undefined) {
        const existing = await this.database.query<{id:number;type:string}>('SELECT id,type FROM signals WHERE id=:id', { replacements: { id }, type: QueryTypes.SELECT, transaction });
        if (!existing.length) throw new ApiError(404, 'SIGNAL_NOT_FOUND', 'Сигнал не найден');
        const detailedTable=(await this.database.query("SELECT name FROM sqlite_master WHERE type='table' AND name='signal_instances'",{type:QueryTypes.SELECT,transaction})).length>0;
        if(input.type!==undefined&&input.type!==existing[0].type&&detailedTable&&(await this.database.query('SELECT id FROM signal_instances WHERE signal_id=:id LIMIT 1',{replacements:{id},type:QueryTypes.SELECT,transaction})).length)throw new ApiError(409,'SIGNAL_TYPE_HAS_INSTANCES','Тип нельзя изменить, пока существуют отдельные экземпляры сигнала');
      }
      const columns = await this.columns(transaction);
      const values: Record<string, unknown> = { ...input };
      const timestamp = new Date().toISOString();
      if (columns.has('updatedAt')) values.updatedAt = timestamp;
      if (id === undefined) {
        values.totalCount = 0;
        if (columns.has('createdAt')) values.createdAt = timestamp;
      }
      const keys = Object.keys(values);
      const replacements = Object.fromEntries(keys.map((field, index) => [`v${index}`, values[field]]));
      if (id === undefined) {
        await this.database.query(`INSERT INTO signals(${keys.map(quoteIdentifier).join(',')}) VALUES(${keys.map((_,index) => `:v${index}`).join(',')})`, { replacements, transaction });
        const [row] = await this.database.query<{ id: number }>('SELECT last_insert_rowid() AS id', { type: QueryTypes.SELECT, transaction }); id = row.id;
      } else {
        await this.database.query(`UPDATE signals SET ${keys.map((field,index) => `${quoteIdentifier(field)}=:v${index}`).join(',')} WHERE id=:id`, { replacements: { ...replacements, id }, transaction });
      }
      const [signal] = await this.database.query(`SELECT s.*, ${totalCount(visibleCounts(accessUserId))} AS totalCount FROM signals s WHERE s.id=:id`, { replacements: { id, accessUserId }, type: QueryTypes.SELECT, transaction });
      return signal;
    });
  }
  async remove(id: number) {
    return this.database.transaction({ type: Transaction.TYPES.IMMEDIATE }, async (transaction) => {
      await this.ensureReady(transaction);
      const existing = await this.database.query('SELECT id FROM signals WHERE id=:id', { replacements: { id }, transaction, type: QueryTypes.SELECT });
      if (!existing.length) throw new ApiError(404, 'SIGNAL_NOT_FOUND', 'Сигнал не найден');
      const assignments = await this.database.query('SELECT id FROM device_signals WHERE signalId=:id LIMIT 1', { replacements: { id }, transaction, type: QueryTypes.SELECT });
      if (assignments.length) throw new ApiError(409, 'SIGNAL_IN_USE', 'Сигнал назначен устройствам. Сначала снимите назначения');
      const templatesAvailable=(await this.database.query("SELECT name FROM sqlite_master WHERE type='table' AND name='device_template_signal_refs'",{type:QueryTypes.SELECT,transaction})).length>0;
      if(templatesAvailable&&(await this.database.query('SELECT version_id FROM device_template_signal_refs WHERE signal_id=:id LIMIT 1',{replacements:{id},type:QueryTypes.SELECT,transaction})).length)throw new ApiError(409,'SIGNAL_IN_TEMPLATE','Определение используется в неизменяемой версии шаблона');
      const rulesAvailable=(await this.database.query("SELECT name FROM sqlite_master WHERE type='table' AND name='project_signal_rule_refs'",{type:QueryTypes.SELECT,transaction})).length>0;
      if(rulesAvailable&&(await this.database.query('SELECT project_id FROM project_signal_rule_refs WHERE signal_id=:id LIMIT 1',{replacements:{id},type:QueryTypes.SELECT,transaction})).length)throw new ApiError(409,'SIGNAL_IN_RULE','Определение используется в профиле правил проекта');
      await this.database.query('DELETE FROM device_signal_overrides WHERE signalId=:id', { replacements: { id }, transaction });
      await this.database.query('DELETE FROM signals WHERE id=:id', { replacements: { id }, transaction });
    });
  }
}
