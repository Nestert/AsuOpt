import { QueryTypes, Sequelize, Transaction, UniqueConstraintError } from 'sequelize';
import { ApiError } from '../errors/ApiError';
import { CreateProjectInput, ProjectDTO, ProjectListInput, UpdateProjectInput } from '../contracts/projects';
import { Page } from '../contracts/devices';
import { ensureProjectCodeAvailable } from './projectCodes';

import { ProjectAccess } from './ProjectAccess';

type Row = { id: number; name: string; code: string; description: string | null; status: ProjectDTO['status']; settings: string | null; created_by: number | null; created_at: string | null; updated_at: string | null; deviceCount: number; documentCount: number; role?: ProjectDTO['role'] };
const fields = `p.*, (SELECT COUNT(*) FROM device_references d WHERE d.project_id=p.id) AS deviceCount,
 (SELECT COUNT(*) FROM documents d WHERE d.project_id=p.id) AS documentCount`;
const dto = (row: Row): ProjectDTO => ({ id: row.id, name: row.name, code: row.code, description: row.description, status: row.status, settings: row.settings, createdBy: row.created_by, createdAt: row.created_at, updatedAt: row.updated_at, deviceCount: row.deviceCount, documentCount: row.documentCount, role: row.role });
export class ProjectMetadataService {
  private readonly access: ProjectAccess;
  constructor(private readonly database: Sequelize) { this.access = new ProjectAccess(database); }
  private select<T extends object>(sql: string, replacements: Record<string, unknown>, transaction: Transaction) { return this.database.query<T>(sql, { type: QueryTypes.SELECT, replacements, transaction }); }
  private async ready(transaction: Transaction) {
    const tables = await this.select("SELECT name FROM sqlite_master WHERE type='table' AND name='schema_migrations'", {}, transaction);
    if (!tables.length || !(await this.select('SELECT version FROM schema_migrations WHERE version=25', {}, transaction)).length) throw new ApiError(503, 'MIGRATION_REQUIRED', 'Для работы с проектами требуется миграция 025');
  }
  private async row(id: number, transaction: Transaction) {
    const [row] = await this.select<Row>(`SELECT ${fields} FROM projects p WHERE p.id=:id`, { id }, transaction);
    if (!row) throw new ApiError(404, 'PROJECT_NOT_FOUND', 'Проект не найден'); return row;
  }
  private async codeAvailable(code: string, transaction: Transaction, id = -1) {
    await ensureProjectCodeAvailable(this.database, code, transaction, id);
  }
  async list(input: ProjectListInput, userId: number): Promise<Page<ProjectDTO>> {
    return this.database.transaction(async (transaction) => {
      await this.ready(transaction);
      const filters = ['1=1'], replacements: Record<string, unknown> = { limit: input.limit, offset: input.offset, userId };
      const joined = "FROM projects p JOIN project_members m ON m.project_id=p.id AND m.user_id=:userId JOIN users u ON u.id=m.user_id AND u.is_active=1 AND u.role IN ('admin','user')";
      if (input.status) { filters.push('p.status=:status'); replacements.status = input.status; }
      if (input.q) { filters.push("(p.name LIKE :q ESCAPE '!' OR p.code LIKE :q ESCAPE '!' OR p.description LIKE :q ESCAPE '!')"); replacements.q = `%${input.q.replace(/[!%_]/g, '!$&')}%`; }
      const where = filters.join(' AND '), sort = { name: 'name', code: 'code', status: 'status', createdAt: 'created_at', updatedAt: 'updated_at' }[input.sort];
      const [count] = await this.select<{ total: number }>(`SELECT COUNT(*) AS total ${joined} WHERE ${where}`, replacements, transaction);
      const rows = await this.select<Row>(`SELECT ${fields},m.role ${joined} WHERE ${where} ORDER BY p.${sort} ${input.order},p.id ASC LIMIT :limit OFFSET :offset`, replacements, transaction);
      return { items: rows.map(dto), total: count.total, limit: input.limit, offset: input.offset };
    });
  }
  async detail(id: number, userId: number) {
    return this.database.transaction(async transaction => {
      await this.ready(transaction);
      const { role } = await this.access.require(id, userId, 'read', transaction);
      return dto({ ...await this.row(id, transaction), role });
    });
  }
  async create(input: CreateProjectInput, userId: number) {
    return this.database.transaction({ type: Transaction.TYPES.IMMEDIATE }, async (transaction) => {
      await this.ready(transaction); await this.codeAvailable(input.code, transaction); const stamp = new Date().toISOString();
      await this.database.query(`INSERT INTO projects(name,code,description,status,settings,created_by,created_at,updated_at) VALUES(:name,:code,:description,'active',:settings,:userId,:stamp,:stamp)`, { replacements: { name: input.name, code: input.code, description: input.description ?? null, settings: input.settings == null ? null : JSON.stringify(input.settings), userId, stamp }, transaction });
      const [row] = await this.select<{ id: number }>('SELECT last_insert_rowid() AS id', {}, transaction); await this.access.grantOwner(row.id, userId, transaction); return dto({ ...await this.row(row.id, transaction), role: 'owner' });
    });
  }
  async update(id: number, input: UpdateProjectInput, userId: number) {
    try {
      return await this.database.transaction({ type: Transaction.TYPES.IMMEDIATE }, async (transaction) => {
        await this.ready(transaction); await this.access.require(id, userId, 'owner', transaction); const current = await this.row(id, transaction);
        if (current.updated_at !== input.expectedUpdatedAt) throw new ApiError(409, 'PROJECT_CHANGED', 'Проект изменён другим запросом. Обновите данные перед сохранением');
        if (current.status === 'archived' && Object.keys(input).some((key) => !['expectedUpdatedAt','status'].includes(key))) throw new ApiError(409, 'PROJECT_ARCHIVED', 'Сначала восстановите проект из архива');
        if (current.code === 'DEFAULT' && ((input.code && input.code !== 'DEFAULT') || (input.status && input.status !== 'active'))) throw new ApiError(409, 'DEFAULT_PROJECT_PROTECTED', 'Основной проект должен оставаться активным с кодом DEFAULT');
        if (input.code) await this.codeAvailable(input.code, transaction, id);
        const values: Record<string, unknown> = {};
        for (const key of ['name','code','description','status'] as const) if (input[key] !== undefined) values[key] = input[key];
        if (input.settings !== undefined) values.settings = input.settings === null ? null : JSON.stringify(input.settings);
        const previous = Date.parse(current.updated_at ?? ''); values.updated_at = new Date(Math.max(Date.now(), Number.isFinite(previous) ? previous + 1 : 0)).toISOString();
        await this.database.query(`UPDATE projects SET ${Object.keys(values).map((key) => `${key}=:${key}`).join(',')} WHERE id=:id`, { replacements: { ...values, id }, transaction });
        return dto({ ...await this.row(id, transaction), role: 'owner' });
      });
    } catch (error) {
      if (error instanceof UniqueConstraintError && /projects\.code/.test(error.original?.message ?? '')) throw new ApiError(409, 'PROJECT_CODE_DUPLICATE', 'Код проекта уже используется', undefined, { code: ['Код должен быть уникальным'] }); throw error;
    }
  }
}
