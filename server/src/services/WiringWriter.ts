import { Sequelize, Transaction } from 'sequelize';
import { ApiError } from '../errors/ApiError';
import { cableCreateSchema, cableCoreCreateSchema, terminalStripCreateSchema, wiringPointCreateSchema, wireConnectionCreateSchema, wiringCircuitCreateSchema, type CableCreate, type CableCoreCreate, type TerminalStripCreate, type WiringPointCreate, type WireConnectionCreate, type WiringCircuitCreate, cablePatchSchema, cableCorePatchSchema, terminalStripPatchSchema, wiringPointPatchSchema, wireConnectionPatchSchema, wiringCircuitPatchSchema, type CablePatch, type CableCorePatch, type TerminalStripPatch, type WiringPointPatch, type WireConnectionPatch, type WiringCircuitPatch, type CableCoreContent, type WiringEntityKind } from '../contracts/wiring';
import { ioStamp } from './IoPlacementDatabase';
import { WiringDatabase, wiringTables } from './WiringDatabase';
import { WiringReader, type WiringDtos } from './WiringReader';

const coreFields = (content: CableCoreContent) => ({ label: content.label, kind: content.kind, color: content.color, section_mm2: content.sectionMm2, description: content.description });
export class WiringWriter {
  readonly db: WiringDatabase;
  readonly reader: WiringReader;
  constructor(database: Sequelize) { this.db = new WiringDatabase(database); this.reader = new WiringReader(database); }
  private create<K extends WiringEntityKind>(projectId: number, kind: K, input: { requestKey: string }, actorId: number, fields: (transaction: Transaction) => Promise<Record<string, unknown>>, afterInsert?: (id: string, transaction: Transaction, operationId: string) => Promise<void>): Promise<WiringDtos[K]> {
    this.db.actor(actorId);
    const receiptInput = { ...input, actorId };
    return this.db.handle(() => this.db.repeatSafe(projectId, 'wiring-create-' + kind, receiptInput, { actorId }, async (transaction, operationId) => {
      const id = await this.db.insert(projectId, kind, await fields(transaction), actorId, transaction);
      if (afterInsert) await afterInsert(id, transaction, operationId);
      const result = await this.reader.dto(projectId, kind, id, transaction);
      await this.db.audit(projectId, kind, id, 'create', actorId, null, result, transaction, operationId);
      return result;
    }));
  }
  async createCable(projectId: number, input: CableCreate, actorId: number) {
    input = cableCreateSchema.parse(input);
    return this.create(projectId, 'cable', input, actorId, async () => ({ label: input.content.label, manufacturer: input.content.manufacturer, article: input.content.article, description: input.content.description, length_m: input.content.lengthM, length_source: input.content.lengthSource }), async (cableId, transaction, operationId) => {
      for (const content of input.cores) {
        const id = await this.db.insert(projectId, 'core', { ...coreFields(content), cable_id: cableId }, actorId, transaction), result = await this.reader.dto(projectId, 'core', id, transaction);
        await this.db.audit(projectId, 'core', id, 'create', actorId, null, result, transaction, operationId);
      }
    });
  }
  async createCore(projectId: number, cableId: string, input: CableCoreCreate, actorId: number) {
    input = cableCoreCreateSchema.parse(input);
    const receiptInput = { ...input, cableId };
    return this.create(projectId, 'core', receiptInput, actorId, async transaction => { await this.db.row(projectId, 'cable', cableId, transaction); return { ...coreFields(input.content), cable_id: cableId }; });
  }
  private async cabinet(projectId: number, id: string | null, transaction: Transaction) {
    if (id != null && !(await this.db.select('SELECT id FROM io_cabinets WHERE project_id=:projectId AND id=:id', { projectId, id }, transaction)).length)
      throw new ApiError(404, 'WIRING_OWNER_NOT_FOUND', 'Шкаф не найден в проекте');
  }
  async createStrip(projectId: number, input: TerminalStripCreate, actorId: number) {
    input = terminalStripCreateSchema.parse(input);
    return this.create(projectId, 'strip', input, actorId, async transaction => { await this.cabinet(projectId, input.content.cabinetId, transaction); return { label: input.content.label, cabinet_id: input.content.cabinetId, location: input.content.location, description: input.content.description }; });
  }
  async createPoint(projectId: number, input: WiringPointCreate, actorId: number) {
    input = wiringPointCreateSchema.parse(input);
    return this.create(projectId, 'point', input, actorId, async transaction => {
      const content = input.content, fields = { kind: content.kind, label: content.label, description: content.description, device_id: null as number | null, channel_id: null as string | null, strip_id: null as string | null, cabinet_id: null as string | null };
      if (content.kind === 'device') {
        if (!(await this.db.select('SELECT id FROM device_references WHERE project_id=:projectId AND id=:id', { projectId, id: content.deviceId }, transaction)).length) throw new ApiError(404, 'WIRING_OWNER_NOT_FOUND', 'Устройство не найдено в проекте');
        fields.device_id = content.deviceId;
      } else if (content.kind === 'channel') {
        if (!(await this.db.select('SELECT id FROM io_channels WHERE project_id=:projectId AND id=:id', { projectId, id: content.channelId }, transaction)).length) throw new ApiError(404, 'WIRING_OWNER_NOT_FOUND', 'Канал не найден в проекте');
        fields.channel_id = content.channelId;
      } else if (content.kind === 'terminal') { await this.db.row(projectId, 'strip', content.stripId, transaction); fields.strip_id = content.stripId; }
      else { await this.cabinet(projectId, content.cabinetId, transaction); fields.cabinet_id = content.cabinetId; }
      return fields;
    });
  }
  async createConnection(projectId: number, input: WireConnectionCreate, actorId: number) {
    input = wireConnectionCreateSchema.parse(input);
    return this.create(projectId, 'connection', input, actorId, async transaction => {
      const content = input.content;
      for (const id of [content.fromPointId, content.toPointId]) if (id != null) await this.db.row(projectId, 'point', id, transaction);
      if (content.kind === 'core') await this.db.row(projectId, 'core', content.coreId, transaction);
      return { kind: content.kind, core_id: content.kind === 'core' ? content.coreId : null, label: content.kind === 'jumper' ? content.label : null, article: content.kind === 'jumper' ? content.article : null, section_mm2: content.kind === 'jumper' ? content.sectionMm2 : null, from_point_id: content.fromPointId, to_point_id: content.toPointId, sharing_kind: content.sharing.kind, sharing_reason: content.sharing.kind === 'shared' ? content.sharing.reason : null, description: content.description };
    });
  }
  async createCircuit(projectId: number, input: WiringCircuitCreate, actorId: number) {
    input = wiringCircuitCreateSchema.parse(input);
    return this.create(projectId, 'circuit', input, actorId, async transaction => {
      for (const id of input.content.connectionIds) {
        const connection = await this.db.row(projectId, 'connection', id, transaction);
        if (connection.sharing_kind === 'exclusive' && (await this.db.select('SELECT circuit_id FROM wire_circuit_connections WHERE project_id=:projectId AND connection_id=:id', { projectId, id }, transaction)).length) throw new ApiError(409, 'WIRING_SHARING_REQUIRED', 'Соединение уже входит в другую цепь. Укажите общее использование и причину');
      }
      for (const id of input.content.instanceIds) if (!(await this.db.select('SELECT id FROM signal_instances WHERE project_id=:projectId AND id=:id', { projectId, id }, transaction)).length) throw new ApiError(404, 'WIRING_INSTANCE_NOT_FOUND', 'Экземпляр сигнала не найден в проекте');
      return { label: input.content.label, kind: input.content.kind, description: input.content.description };
    }, async (id, transaction) => {
      for (const connectionId of input.content.connectionIds) await this.db.execute('INSERT INTO wire_circuit_connections(project_id,circuit_id,connection_id) VALUES(:projectId,:id,:connectionId)', { projectId, id, connectionId }, transaction);
      for (const instanceId of input.content.instanceIds) await this.db.execute('INSERT INTO wire_circuit_instances(project_id,circuit_id,instance_id) VALUES(:projectId,:id,:instanceId)', { projectId, id, instanceId }, transaction);
    });
  }
  private edit<K extends WiringEntityKind>(projectId: number, kind: K, id: string, input: { requestKey: string; expectedUpdatedAt: string }, actorId: number, changes: (row: Record<string, unknown>, transaction: Transaction) => Promise<Record<string, unknown>>, afterUpdate?: (transaction: Transaction) => Promise<void>): Promise<WiringDtos[K]> {
    this.db.actor(actorId);
    const receiptInput = { ...input, id, actorId };
    return this.db.handle(() => this.db.repeatSafe(projectId, 'wiring-edit-' + kind, receiptInput, { actorId }, async (transaction, operationId) => {
      const row = await this.db.row(projectId, kind, id, transaction); this.db.stale(row, input.expectedUpdatedAt);
      const before = await this.reader.dto(projectId, kind, id, transaction), fields = { ...await changes(row, transaction), updated_at: ioStamp(input.expectedUpdatedAt) };
      await this.db.execute(`UPDATE ${wiringTables[kind]} SET ${Object.keys(fields).map(key => key + '=:' + key).join(',')} WHERE project_id=:projectId AND id=:id`, { ...fields, projectId, id }, transaction);
      if (afterUpdate) await afterUpdate(transaction);
      const result = await this.reader.dto(projectId, kind, id, transaction);
      await this.db.audit(projectId, kind, id, 'update', actorId, before, result, transaction, operationId);
      return result;
    }));
  }
  private mapped(changes: object, columns: Record<string, string>): Record<string, unknown> {
    return Object.fromEntries(Object.entries(changes).map(([key, value]) => [columns[key] ?? key, value]));
  }
  async updateCable(projectId: number, id: string, input: CablePatch, actorId: number) {
    input = cablePatchSchema.parse(input);
    return this.edit(projectId, 'cable', id, input, actorId, async () => this.mapped(input.changes, { lengthM: 'length_m', lengthSource: 'length_source' }));
  }
  async updateCore(projectId: number, id: string, input: CableCorePatch, actorId: number) {
    input = cableCorePatchSchema.parse(input);
    return this.edit(projectId, 'core', id, input, actorId, async () => this.mapped(input.changes, { sectionMm2: 'section_mm2' }));
  }
  async updateStrip(projectId: number, id: string, input: TerminalStripPatch, actorId: number) {
    input = terminalStripPatchSchema.parse(input);
    return this.edit(projectId, 'strip', id, input, actorId, async (_, transaction) => { if (input.changes.cabinetId !== undefined) await this.cabinet(projectId, input.changes.cabinetId, transaction); return this.mapped(input.changes, { cabinetId: 'cabinet_id' }); });
  }
  async updatePoint(projectId: number, id: string, input: WiringPointPatch, actorId: number) {
    input = wiringPointPatchSchema.parse(input);
    return this.edit(projectId, 'point', id, input, actorId, async () => ({ ...input.changes }));
  }
  async updateConnection(projectId: number, id: string, input: WireConnectionPatch, actorId: number) {
    input = wireConnectionPatchSchema.parse(input);
    return this.edit(projectId, 'connection', id, input, actorId, async (row, transaction) => {
      if (input.kind !== row.kind) throw new ApiError(409, 'WIRING_KIND_CHANGED', 'Тип физического соединения нельзя менять');
      for (const pointId of [input.changes.fromPointId, input.changes.toPointId]) if (pointId != null) await this.db.row(projectId, 'point', pointId, transaction);
      const { sharing, ...content } = input.changes;
      if (sharing?.kind === 'exclusive' && (await this.db.select('SELECT circuit_id FROM wire_circuit_connections WHERE project_id=:projectId AND connection_id=:id', { projectId, id }, transaction)).length > 1) throw new ApiError(409, 'WIRING_SHARING_REQUIRED', 'Соединение входит в несколько цепей. Сначала удалите лишние связи');
      return { ...this.mapped(content, { fromPointId: 'from_point_id', toPointId: 'to_point_id', sectionMm2: 'section_mm2' }), ...(sharing ? { sharing_kind: sharing.kind, sharing_reason: sharing.kind === 'shared' ? sharing.reason : null } : {}) };
    });
  }
  async updateCircuit(projectId: number, id: string, input: WiringCircuitPatch, actorId: number) {
    input = wiringCircuitPatchSchema.parse(input);
    return this.edit(projectId, 'circuit', id, input, actorId, async (_, transaction) => {
      for (const connectionId of input.changes.connectionIds ?? []) {
        const connection = await this.db.row(projectId, 'connection', connectionId, transaction);
        if (connection.sharing_kind === 'exclusive' && (await this.db.select('SELECT circuit_id FROM wire_circuit_connections WHERE project_id=:projectId AND connection_id=:connectionId AND circuit_id<>:id', { projectId, connectionId, id }, transaction)).length) throw new ApiError(409, 'WIRING_SHARING_REQUIRED', 'Соединение уже входит в другую цепь');
      }
      for (const instanceId of input.changes.instanceIds ?? []) if (!(await this.db.select('SELECT id FROM signal_instances WHERE project_id=:projectId AND id=:instanceId', { projectId, instanceId }, transaction)).length) throw new ApiError(404, 'WIRING_INSTANCE_NOT_FOUND', 'Экземпляр сигнала не найден в проекте');
      return Object.fromEntries(Object.entries(input.changes).filter(([key]) => key !== 'instanceIds' && key !== 'connectionIds'));
    }, async transaction => {
      if (input.changes.connectionIds !== undefined) {
        await this.db.execute('DELETE FROM wire_circuit_connections WHERE project_id=:projectId AND circuit_id=:id', { projectId, id }, transaction);
        for (const connectionId of input.changes.connectionIds) await this.db.execute('INSERT INTO wire_circuit_connections(project_id,circuit_id,connection_id) VALUES(:projectId,:id,:connectionId)', { projectId, id, connectionId }, transaction);
      }
      if (input.changes.instanceIds !== undefined) {
        await this.db.execute('DELETE FROM wire_circuit_instances WHERE project_id=:projectId AND circuit_id=:id', { projectId, id }, transaction);
        for (const instanceId of input.changes.instanceIds) await this.db.execute('INSERT INTO wire_circuit_instances(project_id,circuit_id,instance_id) VALUES(:projectId,:id,:instanceId)', { projectId, id, instanceId }, transaction);
      }
    });
  }

}
