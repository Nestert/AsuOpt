import { randomUUID } from 'crypto';
import { ForeignKeyConstraintError, Transaction, UniqueConstraintError } from 'sequelize';
import { ApiError } from '../errors/ApiError';
import type { WiringEntityKind } from '../contracts/wiring';
import { EngineeringOperations } from './EngineeringOperations';
import { ioStamp } from './IoPlacementDatabase';

export const wiringTables = { cable: 'wire_cables', core: 'wire_cores', strip: 'wire_strips', point: 'wire_points', connection: 'wire_connections', circuit: 'wire_circuits' } as const;
/** Project-scoped transactions, receipts and audit for the physical wiring registry. */
export class WiringDatabase extends EngineeringOperations {
  async project(projectId: number, transaction: Transaction, writable = false) {
    await super.project(projectId, transaction, writable);
    if (!(await this.select('SELECT version FROM schema_migrations WHERE version=19', {}, transaction)).length)
      throw new ApiError(503, 'MIGRATION_REQUIRED', 'Для проводки требуется офлайн-миграция 019');
  }
  actor(actorId: number) {
    if (!Number.isSafeInteger(actorId) || actorId <= 0) throw new ApiError(401, 'ACTOR_REQUIRED', 'Требуется авторизованный пользователь');
  }
  async row(projectId: number, kind: WiringEntityKind, id: string, transaction: Transaction) {
    const [row] = await this.select<Record<string, unknown>>(`SELECT * FROM ${wiringTables[kind]} WHERE project_id=:projectId AND id=:id`, { projectId, id }, transaction);
    if (!row) throw new ApiError(404, 'WIRING_ENTITY_NOT_FOUND', 'Объект проводки не найден в проекте');
    return row;
  }
  stale(row: Record<string, unknown>, expected: string) {
    if (row.updated_at !== expected) throw new ApiError(409, 'WIRING_ENTITY_CHANGED', 'Объект проводки изменён. Обновите данные');
  }
  async insert(projectId: number, kind: WiringEntityKind, fields: Record<string, unknown>, actorId: number, transaction: Transaction) {
    this.actor(actorId);
    const id = randomUUID(), stamp = ioStamp(), values = { ...fields, id, project_id: projectId, created_by: actorId, created_at: stamp, updated_at: stamp };
    await this.execute(`INSERT INTO ${wiringTables[kind]}(${Object.keys(values).join(',')}) VALUES(${Object.keys(values).map(key => ':' + key).join(',')})`, values, transaction);
    return id;
  }
  async audit(projectId: number, kind: WiringEntityKind, id: string, action: string, actorId: number, before: unknown, after: unknown, transaction: Transaction, operationId: string) {
    this.actor(actorId);
    await this.execute('INSERT INTO wire_audit_events(id,project_id,entity_kind,entity_id,action,actor_id,before_json,after_json,operation_id,created_at) VALUES(:auditId,:projectId,:kind,:id,:action,:actorId,:before,:after,:operationId,:stamp)', {
      auditId: randomUUID(), projectId, kind, id, action, actorId, before: before == null ? null : JSON.stringify(before), after: after == null ? null : JSON.stringify(after), operationId, stamp: ioStamp(),
    }, transaction);
  }
  async handle<T>(action: () => Promise<T>): Promise<T> {
    try { return await action(); }
    catch (error) {
      if (error instanceof UniqueConstraintError) throw new ApiError(409, 'WIRING_DUPLICATE', 'Обозначение, контакт или физическая жила уже используются');
      if (error instanceof ForeignKeyConstraintError) throw new ApiError(409, 'WIRING_REFERENCE_IN_USE', 'Связанный объект отсутствует в проекте или используется в проводке');
      throw error;
    }
  }
}
