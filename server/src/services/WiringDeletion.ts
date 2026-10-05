import { Sequelize, Transaction } from 'sequelize';
import { ApiError } from '../errors/ApiError';
import { wiringEntityKindSchema, wiringDeletePreviewSchema, wiringDeleteApplySchema, type WiringEntityKind, type WiringDeleteApply, type WiringDeletePreview } from '../contracts/wiring';
import { engineeringHash } from './EngineeringOperations';
import { WiringDatabase, wiringTables } from './WiringDatabase';
import { WiringReader } from './WiringReader';

/** A preview never turns referenced physical objects into unrecorded missing ends. */
export class WiringDeletion {
  readonly db: WiringDatabase;
  readonly reader: WiringReader;
  constructor(database: Sequelize) { this.db = new WiringDatabase(database); this.reader = new WiringReader(database); }
  private async plan(projectId: number, kind: WiringEntityKind, id: string, expectedUpdatedAt: string, transaction: Transaction) {
    const entity = await this.db.row(projectId, kind, id, transaction); this.db.stale(entity, expectedUpdatedAt);
    const values = { projectId, id }, select = (sql: string) => this.db.select<Record<string, unknown>>(sql, values, transaction);
    const children = kind === 'cable' ? await select('SELECT * FROM wire_cores WHERE project_id=:projectId AND cable_id=:id ORDER BY id') : kind === 'strip' ? await select('SELECT * FROM wire_points WHERE project_id=:projectId AND strip_id=:id ORDER BY id') : [];
    const edges = kind === 'cable' ? await select('SELECT c.* FROM wire_connections c JOIN wire_cores r ON r.project_id=c.project_id AND r.id=c.core_id WHERE r.project_id=:projectId AND r.cable_id=:id ORDER BY c.id')
      : kind === 'core' ? await select('SELECT * FROM wire_connections WHERE project_id=:projectId AND core_id=:id ORDER BY id')
      : kind === 'point' ? await select('SELECT * FROM wire_connections WHERE project_id=:projectId AND (from_point_id=:id OR to_point_id=:id) ORDER BY id')
      : kind === 'strip' ? await select('SELECT c.* FROM wire_connections c WHERE c.project_id=:projectId AND EXISTS(SELECT 1 FROM wire_points p WHERE p.project_id=c.project_id AND p.strip_id=:id AND (p.id=c.from_point_id OR p.id=c.to_point_id)) ORDER BY c.id')
      : kind === 'circuit' ? await select('SELECT c.* FROM wire_connections c JOIN wire_circuit_connections m ON m.project_id=c.project_id AND m.connection_id=c.id WHERE m.project_id=:projectId AND m.circuit_id=:id ORDER BY c.id')
      : kind === 'connection' ? [entity] : [];
    const circuits = kind === 'circuit' ? [entity] : kind === 'connection' ? await select('SELECT c.* FROM wire_circuits c JOIN wire_circuit_connections m ON m.project_id=c.project_id AND m.circuit_id=c.id WHERE m.project_id=:projectId AND m.connection_id=:id ORDER BY c.id')
      : edges.length ? await select(`SELECT DISTINCT k.* FROM wire_circuits k JOIN wire_circuit_connections m ON m.project_id=k.project_id AND m.circuit_id=k.id JOIN wire_connections c ON c.project_id=m.project_id AND c.id=m.connection_id WHERE k.project_id=:projectId AND ${kind === 'cable' ? 'EXISTS(SELECT 1 FROM wire_cores r WHERE r.project_id=c.project_id AND r.id=c.core_id AND r.cable_id=:id)' : kind === 'core' ? 'c.core_id=:id' : kind === 'point' ? '(c.from_point_id=:id OR c.to_point_id=:id)' : 'EXISTS(SELECT 1 FROM wire_points p WHERE p.project_id=c.project_id AND p.strip_id=:id AND (p.id=c.from_point_id OR p.id=c.to_point_id))'} ORDER BY k.id`) : [];
    const memberships = kind === 'circuit' ? await select('SELECT * FROM wire_circuit_connections WHERE project_id=:projectId AND circuit_id=:id ORDER BY connection_id') : [];
    const instances = kind === 'circuit' ? await select('SELECT i.*,m.circuit_id FROM wire_circuit_instances m JOIN signal_instances i ON i.project_id=m.project_id AND i.id=m.instance_id WHERE m.project_id=:projectId AND m.circuit_id=:id ORDER BY i.id') : [];
    if (children.length + edges.length + circuits.length + memberships.length + instances.length > 20000) throw new ApiError(422, 'WIRING_DELETE_TOO_LARGE', 'Слишком много зависимостей для одного удаления. Сначала разъедините объекты');
    const allowed = kind === 'circuit' || (kind === 'connection' ? circuits.length === 0 : edges.length === 0), affected: WiringDeletePreview['affected'] = { cable: 0, core: 0, strip: 0, point: 0, connection: 0, circuit: 0 };
    affected[kind] = 1;
    if (kind === 'cable') affected.core = children.length;
    if (kind === 'strip') affected.point = children.length;
    if (kind !== 'connection') affected.connection = kind === 'circuit' ? memberships.length : edges.length;
    if (kind !== 'circuit') affected.circuit = circuits.length;
    const explanation = !allowed ? [kind === 'connection' ? 'Соединение используется в цепях. Сначала снимите эти связи.' : 'Объект используется в физических соединениях. Сначала явно разъедините концы или удалите соединения.']
      : kind === 'circuit' ? ['Удаляется цепь и её ссылки. Физические соединения и экземпляры сигналов сохраняются.']
      : kind === 'cable' && children.length ? ['Удаляется кабель и перечисленные свободные проводники.']
      : kind === 'strip' && children.length ? ['Удаляется клеммник и перечисленные неподключённые точки.'] : ['Удаляется только выбранный объект.'];
    const preview: WiringDeletePreview = { entityKind: kind, entityId: id, expectedUpdatedAt, previewToken: engineeringHash({ projectId, kind, entity, children, edges, circuits, memberships, instances }), affected, affectedCircuitIds: circuits.map(row => String(row.id)), allowed, explanation };
    return { preview, children };
  }
  async preview(projectId: number, kind: WiringEntityKind, id: string, input: { expectedUpdatedAt: string }) {
    kind = wiringEntityKindSchema.parse(kind); input = wiringDeletePreviewSchema.parse(input);
    return this.db.read(projectId, async transaction => (await this.plan(projectId, kind, id, input.expectedUpdatedAt, transaction)).preview);
  }
  async remove(projectId: number, kind: WiringEntityKind, id: string, input: WiringDeleteApply, actorId: number) {
    kind = wiringEntityKindSchema.parse(kind); input = wiringDeleteApplySchema.parse(input); this.db.actor(actorId);
    const receiptInput = { ...input, kind, id, actorId };
    return this.db.handle(() => this.db.repeatSafe(projectId, 'wiring-delete', receiptInput, { actorId }, async (transaction, operationId) => {
      const plan = await this.plan(projectId, kind, id, input.expectedUpdatedAt, transaction);
      if (plan.preview.previewToken !== input.previewToken) throw new ApiError(409, 'WIRING_PREVIEW_STALE', 'Зависимости проводки изменились. Повторите предпросмотр');
      if (!plan.preview.allowed) throw new ApiError(409, 'WIRING_ENTITY_IN_USE', plan.preview.explanation[0]);
      const before = await this.reader.dto(projectId, kind, id, transaction);
      if (kind === 'circuit') {
        await this.db.execute('DELETE FROM wire_circuit_connections WHERE project_id=:projectId AND circuit_id=:id', { projectId, id }, transaction);
        await this.db.execute('DELETE FROM wire_circuit_instances WHERE project_id=:projectId AND circuit_id=:id', { projectId, id }, transaction);
      }
      for (const child of plan.children) {
        const childKind = kind === 'cable' ? 'core' : 'point', childId = String(child.id), childBefore = await this.reader.dto(projectId, childKind, childId, transaction);
        await this.db.execute(`DELETE FROM ${wiringTables[childKind]} WHERE project_id=:projectId AND id=:id`, { projectId, id: childId }, transaction);
        await this.db.audit(projectId, childKind, childId, 'delete', actorId, childBefore, null, transaction, operationId);
      }
      await this.db.execute(`DELETE FROM ${wiringTables[kind]} WHERE project_id=:projectId AND id=:id`, { projectId, id }, transaction);
      await this.db.audit(projectId, kind, id, 'delete', actorId, before, null, transaction, operationId);
      return { removedId: id, affected: plan.preview.affected };
    }));
  }
}
