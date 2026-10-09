import { releaseDeviceChannels } from './IoPlacementGuards';
import { guardDeviceWiring } from './WiringGuards';
import { createHash } from 'crypto';
import { QueryTypes, Sequelize, Transaction, UniqueConstraintError } from 'sequelize';
import { ApiError } from '../errors/ApiError';
import { ProjectDeviceReader } from './ProjectDeviceReader';
import { quoteIdentifier } from '../migrations/sqliteTable';
import { AutoAssignInput, BatchInput, CreateDeviceInput, UpdateDeviceInput, createDeviceSchema, updateDeviceSchema } from '../contracts/devices';

import { auditContext, AuditActor, AuditContext, DeviceAudit } from './DeviceAudit';

type Row = Record<string, unknown> & { id: number; project_id: number; dataCategory: string; updatedAt: string | null };
type Patch = Record<string, unknown>;
type BatchOperation = { operation: 'keep' | 'set' | 'clear'; value?: unknown };
export type ImportDeviceAction = {kind:'create';input:CreateDeviceInput}|{kind:'update';deviceId:number;input:UpdateDeviceInput};
export type EngineeringWriteAction = {
  device: ImportDeviceAction | {kind:'preserve';deviceId:number};
  automaticSignals: Array<{signalId:number;count:number}>;
  removeAutomaticSignals?: Array<{signalId:number;expectedCount:number}>;
  action: 'templateCreate' | 'templateUpdate' | 'signalRules';
};
const normalize = (value: unknown): string => String(value ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('ru');

export class ProjectDeviceWriter {
  private readonly reader: ProjectDeviceReader;
  private readonly audit: DeviceAudit;
  constructor(private readonly database: Sequelize) { this.reader = new ProjectDeviceReader(database); this.audit = new DeviceAudit(database); }

  private async select<T extends object>(sql: string, replacements: Patch, transaction: Transaction): Promise<T[]> {
    return this.database.query<T>(sql, { replacements, transaction, type: QueryTypes.SELECT });
  }
  private query(sql: string, replacements: Patch, transaction: Transaction) {
    return this.database.query(sql, { replacements, transaction });
  }
  private async write<T>(projectId: number, callback: (_transaction: Transaction) => Promise<T>): Promise<T> {
    try {
      return await this.database.transaction({ type: Transaction.TYPES.IMMEDIATE }, async (transaction) => {
        await this.ensureWritable(projectId,transaction);
        return callback(transaction);
      });
    } catch (error) {
      // Sequelize maps SQLite trigger/CHECK failures to UniqueConstraintError
      // too. Only a real designation uniqueness failure is a user conflict.
      if (error instanceof UniqueConstraintError && /UNIQUE constraint failed:.*device_references\.posDesignation/i.test(error.original?.message ?? '')) {
        throw new ApiError(409, 'DEVICE_DUPLICATE', 'Позиционное обозначение уже занято в этом проекте', undefined, { 'device.posDesignation': ['Обозначение должно быть уникальным в проекте'] });
      }
      throw error;
    }
  }
  private async ensureWritable(projectId:number,transaction:Transaction) {
    const tables=await this.select("SELECT name FROM sqlite_master WHERE type='table' AND name='schema_migrations'",{},transaction);
    const versions=tables.length?await this.select('SELECT version FROM schema_migrations WHERE version=7',{},transaction):[];
    if(!versions.length)throw new ApiError(503,'MIGRATION_REQUIRED','Для записи API v2 требуется миграция 007');
    const [project]=await this.select<{status:string}>('SELECT status FROM projects WHERE id=:projectId',{projectId},transaction);
    if(!project)throw new ApiError(404,'PROJECT_NOT_FOUND','Проект не найден');
    if(project.status==='archived')throw new ApiError(409,'PROJECT_ARCHIVED','Архивный проект доступен только для чтения');
  }
  private async device(projectId: number, deviceId: number, transaction: Transaction): Promise<Row> {
    const [device] = await this.select<Row>('SELECT * FROM device_references WHERE project_id=:projectId AND id=:deviceId', { projectId, deviceId }, transaction);
    if (!device) throw new ApiError(404, 'DEVICE_NOT_FOUND', 'Устройство не найдено в выбранном проекте');
    return device;
  }
  private ensureVersion(row: Row, expectedUpdatedAt: string | null): void {
    if (row.updatedAt !== expectedUpdatedAt) throw new ApiError(409, 'DEVICE_CHANGED', 'Устройство изменено другим запросом. Обновите карточку перед сохранением');
  }
  private timestamp(row?: Row): string {
    const previous = Date.parse(row?.updatedAt ?? '');
    return new Date(Math.max(Date.now(), Number.isFinite(previous) ? previous + 1 : 0)).toISOString();
  }
  private async columns(table: string, transaction: Transaction): Promise<Set<string>> {
    const rows = await this.select<{ name: string }>(`PRAGMA table_info(${quoteIdentifier(table)})`, {}, transaction);
    return new Set(rows.map((row) => row.name));
  }
  private async insert(table: string, values: Patch, transaction: Transaction): Promise<number> {
    const keys = Object.keys(values);
    await this.query(`INSERT INTO ${quoteIdentifier(table)} (${keys.map(quoteIdentifier).join(',')}) VALUES (${keys.map((_, index) => `:v${index}`).join(',')})`,
      Object.fromEntries(keys.map((key, index) => [`v${index}`, values[key]])), transaction);
    const [row] = await this.select<{ id: number }>('SELECT last_insert_rowid() AS id', {}, transaction);
    return row.id;
  }
  private async patch(table: string, where: string, filters: Patch, values: Patch, transaction: Transaction): Promise<void> {
    const keys = Object.keys(values);
    if (!keys.length) return;
    await this.query(`UPDATE ${quoteIdentifier(table)} SET ${keys.map((key, index) => `${quoteIdentifier(key)}=:v${index}`).join(',')} WHERE ${where}`,
      { ...filters, ...Object.fromEntries(keys.map((key, index) => [`v${index}`, values[key]])) }, transaction);
  }
  private async parent(projectId: number, deviceId: number | undefined, parentId: unknown, transaction: Transaction): Promise<void> {
    if (parentId === undefined || parentId === null) return;
    const seen = new Set<number>(deviceId === undefined ? [] : [deviceId]);
    let current: number | null = Number(parentId);
    while (current !== null) {
      if (seen.has(current)) throw new ApiError(400, 'DEVICE_PARENT_CYCLE', 'Связь родителя создаёт цикл', undefined, { 'device.parentDeviceReferenceId': ['Нельзя создать цикл устройств'] });
      seen.add(current);
      const row = await this.device(projectId, current, transaction);
      current = row.parentDeviceReferenceId === null ? null : Number(row.parentDeviceReferenceId);
    }
  }
  private async parameters(projectId: number, deviceId: number, category: string, input: { kip?: Patch; zra?: Patch }, timestamp: string, transaction: Transaction): Promise<void> {
    if ((input.kip !== undefined && category !== 'kip') || (input.zra !== undefined && category !== 'zra')) {
      throw new ApiError(400, 'PARAMETER_CATEGORY_MISMATCH', 'Параметры не соответствуют категории устройства', undefined, { 'device.dataCategory': ['Проверьте категорию и специальные параметры'] });
    }
    if (category === 'unknown') return;
    const table = category === 'kip' ? 'kips' : 'zras';
    const values = input[category as 'kip' | 'zra'] ?? {};
    const columns = await this.columns(table, transaction);
    const [existing] = await this.select<{ id: number }>(`SELECT id FROM ${table} WHERE deviceReferenceId=:deviceId`, { deviceId }, transaction);
    const timestamps: Patch = {};
    if (columns.has('updatedAt')) timestamps.updatedAt = timestamp;
    if (existing) await this.patch(table, 'deviceReferenceId=:deviceId', { deviceId }, { ...values, ...timestamps }, transaction);
    else {
      if (columns.has('createdAt')) timestamps.createdAt = timestamp;
      if (columns.has('project_id')) timestamps.project_id = projectId;
      await this.insert(table, { deviceReferenceId: deviceId, ...values, ...timestamps }, transaction);
    }
  }

  async create(projectId: number, input: CreateDeviceInput, actor: AuditActor = {}) {
    const deviceId = await this.write(projectId, transaction => this.createInTransaction(projectId,input,transaction,auditContext(actor)));
    return this.reader.detail(projectId, deviceId);
  }
  private async createInTransaction(projectId:number,input:CreateDeviceInput,transaction:Transaction,context:AuditContext,action='create',recordAudit=true) {
      await this.parent(projectId, undefined, input.device.parentDeviceReferenceId, transaction);
      const timestamp = this.timestamp();
      const id = await this.insert('device_references', { ...input.device, project_id: projectId, createdAt: timestamp, updatedAt: timestamp }, transaction);
      await this.parameters(projectId, id, input.device.dataCategory ?? 'unknown', input, timestamp, transaction);
      if(recordAudit)await this.audit.record(projectId,id,null,action,context,transaction);
      return id;
  }

  async update(projectId: number, deviceId: number, input: UpdateDeviceInput, actor: AuditActor = {}) {
    await this.write(projectId,transaction=>this.updateInTransaction(projectId,deviceId,input,transaction,auditContext(actor)));
    return this.reader.detail(projectId, deviceId);
  }
  private async updateInTransaction(projectId:number,deviceId:number,input:UpdateDeviceInput,transaction:Transaction,context:AuditContext,action='update',recordAudit=true) {
      const row = await this.device(projectId, deviceId, transaction);
      const before = await this.audit.capture(projectId,deviceId,transaction);
      this.ensureVersion(row, input.expectedUpdatedAt);
      const patch = input.device ?? {};
      if (!Object.keys(patch).length && !input.kip && !input.zra) throw new ApiError(400, 'EMPTY_UPDATE', 'Нет полей для обновления');
      await this.parent(projectId, deviceId, patch.parentDeviceReferenceId, transaction);
      const category = patch.dataCategory ?? row.dataCategory;
      if (category !== row.dataCategory) {
        for (const table of ['kips', 'zras']) {
          const records = await this.select<Patch>(`SELECT * FROM ${table} WHERE deviceReferenceId=:deviceId`, { deviceId }, transaction);
          const populated = records.some((record) => Object.entries(record).some(([key, value]) =>
            !['id', 'deviceReferenceId', 'createdAt', 'updatedAt', 'project_id'].includes(key) && value !== null && value !== ''));
          if (populated && !input.clearPreviousParameters) throw new ApiError(409, 'CATEGORY_PARAMETERS_PRESENT', 'Смена категории удалит специальные параметры. Подтвердите очистку', undefined, { 'device.dataCategory': ['Существующие параметры требуют подтверждения очистки'] });
          await this.query(`DELETE FROM ${table} WHERE deviceReferenceId=:deviceId`, { deviceId }, transaction);
        }
      }
      const timestamp = this.timestamp(row);
      await this.patch('device_references', 'id=:deviceId AND project_id=:projectId', { deviceId, projectId }, { ...patch, updatedAt: timestamp }, transaction);
      await this.parameters(projectId, deviceId, category, input, timestamp, transaction);
      if(recordAudit)await this.audit.record(projectId,deviceId,before,action,context,transaction);
  }

  /** Caller owns the preview/idempotency transaction. Manual assignments and exclusions remain authoritative. */
  async applyEngineeringWrites(projectId:number,actions:EngineeringWriteAction[],transaction:Transaction,actor:AuditActor = {},recordAudit=true):Promise<number[]> {
    await this.ensureWritable(projectId,transaction);
    const context=auditContext(actor), ids:number[]=[], touched=new Set<number>();
    for(const item of actions) {
      const action=item.device;
      const before=action.kind==='create'?null:await this.audit.capture(projectId,action.deviceId,transaction);
      const id=action.kind==='create'
        ?await this.createInTransaction(projectId,createDeviceSchema.parse(action.input),transaction,context,item.action,false)
        :action.deviceId;
      if(action.kind==='update')await this.updateInTransaction(projectId,id,updateDeviceSchema.parse(action.input),transaction,context,item.action,false);
      const device=await this.device(projectId,id,transaction), timestamp=this.timestamp(device);
      let signalsChanged=false;
      for(const removal of item.removeAutomaticSignals??[]) {
        const rows=await this.select<{count:number;source:string}>('SELECT count,source FROM device_signals WHERE project_id=:projectId AND deviceReferenceId=:id AND signalId=:signalId',{projectId,id,signalId:removal.signalId},transaction);
        if(rows[0]?.source!=='automatic'||rows[0].count!==removal.expectedCount)continue;
        await this.query('DELETE FROM device_signals WHERE project_id=:projectId AND deviceReferenceId=:id AND signalId=:signalId',{projectId,id,signalId:removal.signalId},transaction);
        touched.add(removal.signalId);signalsChanged=true;
      }
      for(const signal of item.automaticSignals) {
        if(!Number.isInteger(signal.count)||signal.count<1||signal.count>1000000)throw new ApiError(400,'INVALID_SIGNAL_COUNT','Некорректное количество сигнала');
        if(!(await this.select('SELECT id FROM signals WHERE id=:signalId',{signalId:signal.signalId},transaction)).length)throw new ApiError(404,'SIGNAL_NOT_FOUND','Сигнал отсутствует в справочнике');
        const rows=await this.select<{count:number;source:string}>('SELECT count,source FROM device_signals WHERE project_id=:projectId AND deviceReferenceId=:id AND signalId=:signalId',{projectId,id,signalId:signal.signalId},transaction);
        const excluded=(await this.select('SELECT signalId FROM device_signal_overrides WHERE deviceReferenceId=:id AND signalId=:signalId',{id,signalId:signal.signalId},transaction)).length>0;
        if(excluded||rows[0]?.source==='manual'||rows[0]?.count===signal.count)continue;
        await this.query("INSERT INTO device_signals(deviceReferenceId,signalId,count,project_id,source,createdAt,updatedAt) VALUES(:id,:signalId,:count,:projectId,'automatic',:timestamp,:timestamp) ON CONFLICT(deviceReferenceId,signalId) DO UPDATE SET count=excluded.count,source='automatic',updatedAt=excluded.updatedAt",{projectId,id,...signal,timestamp},transaction);
        touched.add(signal.signalId);signalsChanged=true;
      }
      if(signalsChanged)await this.patch('device_references','id=:id AND project_id=:projectId',{id,projectId},{updatedAt:timestamp},transaction);
      if(recordAudit)await this.audit.record(projectId,id,before,item.action,context,transaction);ids.push(id);
    }
    await this.refreshTotals([...touched],transaction);
    return ids;
  }

  /** The import report and queue acknowledgement share the caller's transaction. */
  async applyImport(projectId:number,actions:ImportDeviceAction[],transaction:Transaction,actor:AuditActor = {}):Promise<number[]> {
    await this.ensureWritable(projectId,transaction);
    const context=auditContext({...actor,source:actor.source??'import'}), ids:number[]=[];
    for(const action of actions) {
      if(action.kind==='create')ids.push(await this.createInTransaction(projectId,action.input,transaction,context,'importCreate'));
      else {await this.updateInTransaction(projectId,action.deviceId,action.input,transaction,context,'importUpdate');ids.push(action.deviceId);}
    }
    return ids;
  }

  private async refreshTotals(signalIds: number[], transaction: Transaction): Promise<void> {
    if (!signalIds.length) return;
    await this.query(`UPDATE signals SET totalCount=COALESCE((SELECT SUM(a.count) FROM device_signals a
      JOIN device_references r ON r.id=a.deviceReferenceId AND r.project_id=a.project_id WHERE a.signalId=signals.id),0)
      WHERE id IN (:signalIds)`, { signalIds }, transaction);
  }

  async remove(projectId: number, deviceId: number, expectedUpdatedAt: string | null, actor: AuditActor = {}): Promise<void> {
    await this.write(projectId, async (transaction) => {
      const row = await this.device(projectId, deviceId, transaction);
      const context=auditContext(actor), before=await this.audit.capture(projectId,deviceId,transaction);
      this.ensureVersion(row, expectedUpdatedAt);
      await guardDeviceWiring(this.database,projectId,deviceId,transaction);
      const signals = await this.select<{ signalId: number }>('SELECT signalId FROM device_signals WHERE deviceReferenceId=:deviceId', { deviceId }, transaction);
      await releaseDeviceChannels(this.database,projectId,deviceId,transaction);
      await this.query('DELETE FROM device_signals WHERE deviceReferenceId=:deviceId', { deviceId }, transaction);
      for (const table of ['kips', 'zras']) await this.query(`DELETE FROM ${table} WHERE deviceReferenceId=:deviceId`, { deviceId }, transaction);
      await this.query('DELETE FROM device_identity_map WHERE deviceReferenceId=:deviceId', { deviceId }, transaction);
      const children = await this.select<Row>('SELECT * FROM device_references WHERE project_id=:projectId AND parentDeviceReferenceId=:deviceId', { projectId, deviceId }, transaction);
      for (const child of children) {
        const childBefore=await this.audit.capture(projectId,child.id,transaction);
        await this.patch('device_references', 'id=:id AND project_id=:projectId', { id: child.id, projectId }, { parentDeviceReferenceId: null, updatedAt: this.timestamp(child) }, transaction);
        await this.audit.record(projectId,child.id,childBefore,'detachParent',context,transaction);
      }
      await this.query('DELETE FROM device_references WHERE id=:deviceId AND project_id=:projectId', { projectId, deviceId }, transaction);
      await this.refreshTotals(signals.map((signal) => signal.signalId), transaction);
      await this.audit.record(projectId,deviceId,before,'remove',context,transaction);
    });
  }

  private async detailedSignalCount(projectId:number,deviceId:number,signalId:number,transaction:Transaction):Promise<number>{
    if(!(await this.select("SELECT name FROM sqlite_master WHERE type='table' AND name='signal_instances'",{},transaction)).length)return 0;
    const [row]=await this.select<{total:number}>('SELECT COUNT(*) total FROM signal_instances WHERE project_id=:projectId AND device_id=:deviceId AND signal_id=:signalId',{projectId,deviceId,signalId},transaction);return row.total;
  }
  /** Instance metadata and canonical assignment changes share the existing writer/audit transaction. */
  async writeSignalDetails<T>(projectId:number,deviceId:number,transaction:Transaction,actor:AuditActor,action:string,change:(_stamp:string)=>Promise<T>):Promise<T>{
    await this.ensureWritable(projectId,transaction);const device=await this.device(projectId,deviceId,transaction),before=await this.audit.capture(projectId,deviceId,transaction);
    // A copied instance or another engineering write may have a newer stamp than its device.
    const latestInstance=(before?.signalInstances??[]).reduce((latest,row)=>Math.max(latest,Date.parse(row.updatedAt)||0),0),stamp=new Date(Math.max(Date.parse(this.timestamp(device)),latestInstance+1)).toISOString();
    const result=await change(stamp);await this.patch('device_references','id=:deviceId AND project_id=:projectId',{deviceId,projectId},{updatedAt:stamp},transaction);await this.audit.record(projectId,deviceId,before,action,auditContext({...actor,source:actor.source??'signal-detail'}),transaction);return result;
  }

  async assignSignal(projectId: number, deviceId: number, signalId: number, count: number, actor: AuditActor = {}) {
    await this.write(projectId, async (transaction) => {
      const device = await this.device(projectId, deviceId, transaction);
      const context=auditContext(actor), before=await this.audit.capture(projectId,deviceId,transaction);
      const [signal] = await this.select('SELECT id FROM signals WHERE id=:signalId', { signalId }, transaction);
      if (!signal) throw new ApiError(404, 'SIGNAL_NOT_FOUND', 'Сигнал не найден в общем справочнике');
      const detailed=await this.detailedSignalCount(projectId,deviceId,signalId,transaction);if(count<detailed)throw new ApiError(409,'SIGNAL_DETAIL_COUNT_CONFLICT','Количество меньше числа детализированных экземпляров. Сначала верните лишние экземпляры в количественный учёт',undefined,{count:[`Детализировано: ${detailed}`]});
      const timestamp = this.timestamp(device);
      await this.query('DELETE FROM device_signal_overrides WHERE deviceReferenceId=:deviceId AND signalId=:signalId', { deviceId, signalId }, transaction);
      await this.query(`INSERT INTO device_signals(deviceReferenceId,signalId,count,project_id,source,createdAt,updatedAt)
        VALUES(:deviceId,:signalId,:count,:projectId,'manual',:timestamp,:timestamp)
        ON CONFLICT(deviceReferenceId,signalId) DO UPDATE SET count=excluded.count,source='manual',updatedAt=excluded.updatedAt`,
        { deviceId, signalId, count, projectId, timestamp }, transaction);
      await this.patch('device_references', 'id=:deviceId', { deviceId }, { updatedAt: timestamp }, transaction);
      await this.refreshTotals([signalId], transaction);
      await this.audit.record(projectId,deviceId,before,'assign',context,transaction);
    });
    return this.reader.detail(projectId, deviceId);
  }

  async unassignSignal(projectId: number, deviceId: number, signalId: number, actor: AuditActor = {}): Promise<void> {
    await this.write(projectId, async (transaction) => {
      const device = await this.device(projectId, deviceId, transaction);
      const context=auditContext(actor), before=await this.audit.capture(projectId,deviceId,transaction);
      const rows = await this.select('SELECT id FROM device_signals WHERE deviceReferenceId=:deviceId AND signalId=:signalId AND project_id=:projectId', { deviceId, signalId, projectId }, transaction);
      if (!rows.length) throw new ApiError(404, 'ASSIGNMENT_NOT_FOUND', 'Назначение сигнала не найдено');
      if(await this.detailedSignalCount(projectId,deviceId,signalId,transaction))throw new ApiError(409,'SIGNAL_INSTANCES_PRESENT','Сначала верните экземпляры в количественный учёт; снятие назначения не должно потерять детализацию');
      await this.query('INSERT OR IGNORE INTO device_signal_overrides(deviceReferenceId,signalId) VALUES(:deviceId,:signalId)', { deviceId, signalId }, transaction);
      await this.query('DELETE FROM device_signals WHERE deviceReferenceId=:deviceId AND signalId=:signalId AND project_id=:projectId', { deviceId, signalId, projectId }, transaction);
      await this.patch('device_references', 'id=:deviceId', { deviceId }, { updatedAt: this.timestamp(device) }, transaction);
      await this.refreshTotals([signalId], transaction);
      await this.audit.record(projectId,deviceId,before,'unassign',context,transaction);
    });
  }

  private batchPatch(operations: Patch, scope: string): Patch {
    const values: Patch = {};
    for (const [field, raw] of Object.entries(operations)) {
      const operation = raw as BatchOperation;
      if (operation.operation === 'keep') continue;
      if (operation.operation === 'clear' && field === 'deviceType') throw new ApiError(400, 'REQUIRED_FIELD', 'Тип устройства нельзя очистить', undefined, { [`changes.${scope}.${field}`]: ['Обязательное поле нельзя очистить'] });
      values[field] = operation.operation === 'clear' ? null : operation.value;
    }
    return values;
  }
  private async batchSnapshot(projectId: number, input: BatchInput, transaction: Transaction) {
    const devicePatch = this.batchPatch(input.changes.device, 'device');
    const kipPatch = this.batchPatch(input.changes.kip, 'kip');
    const zraPatch = this.batchPatch(input.changes.zra, 'zra');
    if (![devicePatch, kipPatch, zraPatch].some((patch) => Object.keys(patch).length)) throw new ApiError(400, 'EMPTY_UPDATE', 'Выберите поля для массового изменения');
    const snapshots: Array<{ before: { device: Row; kip: Patch | null; zra: Patch | null }; after: { device: Patch; kip: Patch | null; zra: Patch | null }; changed: boolean }> = [];
    for (const deviceId of [...input.deviceIds].sort((a, b) => a - b)) {
      const device = await this.device(projectId, deviceId, transaction);
      if ((Object.keys(kipPatch).length && device.dataCategory !== 'kip') || (Object.keys(zraPatch).length && device.dataCategory !== 'zra')) throw new ApiError(400, 'PARAMETER_CATEGORY_MISMATCH', `Параметры не соответствуют категории устройства ${device.posDesignation}`);
      const [kip] = await this.select<Patch>('SELECT * FROM kips WHERE deviceReferenceId=:deviceId', { deviceId }, transaction);
      const [zra] = await this.select<Patch>('SELECT * FROM zras WHERE deviceReferenceId=:deviceId', { deviceId }, transaction);
      const before = { device, kip: kip ?? null, zra: zra ?? null };
      const after = { device: { ...device, ...devicePatch }, kip: device.dataCategory === 'kip' ? { ...(kip ?? {}), ...kipPatch } : null,
        zra: device.dataCategory === 'zra' ? { ...(zra ?? {}), ...zraPatch } : null };
      const changed = Object.entries(devicePatch).some(([key, value]) => device[key] !== value)
        || Object.entries(kipPatch).some(([key, value]) => (kip?.[key] ?? null) !== value)
        || Object.entries(zraPatch).some(([key, value]) => (zra?.[key] ?? null) !== value);
      snapshots.push({ before, after, changed });
    }
    const previewToken = createHash('sha256').update(JSON.stringify({ projectId, changes: input.changes, snapshots })).digest('hex');
    return { snapshots, previewToken, devicePatch, kipPatch, zraPatch };
  }

  async previewBatch(projectId: number, input: BatchInput) {
    return this.write(projectId, async (transaction) => {
      const { snapshots, previewToken } = await this.batchSnapshot(projectId, input, transaction);
      return { items: snapshots, total: snapshots.length, affected: snapshots.filter((item) => item.changed).length, previewToken };
    });
  }

  async applyBatch(projectId: number, input: BatchInput, previewToken: string, actor: AuditActor = {}) {
    return this.write(projectId, async (transaction) => {
      const snapshot = await this.batchSnapshot(projectId, input, transaction);
      if (previewToken !== snapshot.previewToken) throw new ApiError(409, 'BATCH_PREVIEW_STALE', 'Данные или набор изменений отличаются от предпросмотра. Выполните проверку ещё раз');
      const context=auditContext(actor);
      let updated = 0;
      for (const item of snapshot.snapshots.filter((item) => item.changed)) {
        const { device } = item.before;
        const before=await this.audit.capture(projectId,device.id,transaction);
        const timestamp = this.timestamp(device);
        await this.patch('device_references', 'id=:deviceId AND project_id=:projectId', { deviceId: device.id, projectId }, { ...snapshot.devicePatch, updatedAt: timestamp }, transaction);
        const special = device.dataCategory === 'kip' ? { kip: snapshot.kipPatch } : device.dataCategory === 'zra' ? { zra: snapshot.zraPatch } : {};
        await this.parameters(projectId, device.id, device.dataCategory, special, timestamp, transaction);
        await this.audit.record(projectId,device.id,before,'batch',context,transaction);
        updated += 1;
      }
      return { updated, deviceIds: snapshot.snapshots.filter((item) => item.changed).map((item) => item.before.device.id) };
    });
  }

  async previewInverse(projectId:number,operationId:string) {
    return this.write(projectId, transaction => this.audit.inverse(projectId,operationId,transaction));
  }
  async applyInverse(projectId:number,operationId:string,previewToken:string,actor:AuditActor = {}) {
    return this.write(projectId,async transaction => {
      const preview=await this.audit.inverse(projectId,operationId,transaction);
      if (preview.previewToken!==previewToken) throw new ApiError(409,'AUDIT_PREVIEW_STALE','Данные изменились после предпросмотра. Проверьте восстановление снова');
      const context=auditContext({...actor,source:'inverse'});
      for (const item of preview.items) {
        const current=await this.device(projectId,item.deviceId,transaction);
        const patches:Record<'device'|'kip'|'zra',Patch>={device:{},kip:{},zra:{}};
        for(const field of item.fields) patches[field.scope][field.field]=field.restore;
        const input={expectedUpdatedAt:current.updatedAt,device:patches.device,...(Object.keys(patches.kip).length?{kip:patches.kip}:{}),...(Object.keys(patches.zra).length?{zra:patches.zra}:{}),clearPreviousParameters:false} as UpdateDeviceInput;
        await this.updateInTransaction(projectId,item.deviceId,updateDeviceSchema.parse(input),transaction,context,`inverse:${operationId}`);
      }
      return {updated:preview.total,operationId:context.operationId};
    });
  }

  async autoAssign(projectId: number, input: AutoAssignInput, actor: AuditActor = {}) {
    return this.write(projectId, async (transaction) => {
      const dictionary = await this.select<{ id: number; category: string }>('SELECT id,category FROM signals', {}, transaction);
      const signals = dictionary.filter((signal) => normalize(signal.category) === normalize(input.signalCategory));
      if (!signals.length) throw new ApiError(404, 'SIGNAL_CATEGORY_NOT_FOUND', 'В общем справочнике нет сигналов выбранной категории');
      const context=auditContext(actor);
      let created = 0;
      let preserved = 0;
      for (const deviceId of input.deviceIds) {
        const device = await this.device(projectId, deviceId, transaction);
        const before=await this.audit.capture(projectId,deviceId,transaction);
        const [kip] = await this.select<{ connectionScheme?: string }>('SELECT * FROM kips WHERE deviceReferenceId=:deviceId', { deviceId }, transaction);
        const [zra] = await this.select<{ category?: string }>('SELECT * FROM zras WHERE deviceReferenceId=:deviceId', { deviceId }, transaction);
        if (![device.deviceType, kip?.connectionScheme, zra?.category].some((value) => value && normalize(value) === normalize(input.signalCategory))) {
          throw new ApiError(400, 'SIGNAL_CATEGORY_MISMATCH', `Категория сигналов не соответствует устройству ${device.posDesignation}`);
        }
        let deviceChanged = false;
        const timestamp = this.timestamp(device);
        for (const signal of signals) {
          const existing = await this.select(`SELECT id FROM device_signals WHERE deviceReferenceId=:deviceId AND signalId=:signalId
            UNION ALL SELECT signalId AS id FROM device_signal_overrides WHERE deviceReferenceId=:deviceId AND signalId=:signalId`,
            { deviceId, signalId: signal.id }, transaction);
          if (existing.length) { preserved += 1; continue; }
          await this.insert('device_signals', { deviceReferenceId: deviceId, signalId: signal.id, count: 1, project_id: projectId, source: 'automatic', createdAt: timestamp, updatedAt: timestamp }, transaction);
          created += 1;
          deviceChanged = true;
        }
        if (deviceChanged) {
          await this.patch('device_references', 'id=:deviceId', { deviceId }, { updatedAt: timestamp }, transaction);
          await this.audit.record(projectId,deviceId,before,'autoAssign',context,transaction);
        }
      }
      await this.refreshTotals(signals.map((signal) => signal.id), transaction);
      return { created, preserved, devices: input.deviceIds.length };
    });
  }
}
