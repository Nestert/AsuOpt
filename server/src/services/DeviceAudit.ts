import { captureIoAssignments } from './IoPlacementGuards';
import { createHash, randomUUID } from 'crypto';
import { QueryTypes, Sequelize, Transaction } from 'sequelize';
import { ApiError } from '../errors/ApiError';
import { deviceShape, kipShape, zraShape } from '../contracts/devices';
import type { AuditInversePreview, AuditSnapshot, DeviceAuditEvent, DeviceAuditPage } from '../contracts/deviceAudit';

export interface AuditActor { actorId?: number; requestId?: string; source?: string; operationId?: string }
export type AuditContext = AuditActor & { operationId: string };
export const auditContext = (actor: AuditActor = {}): AuditContext => ({ ...actor, operationId: actor.operationId ?? randomUUID() });
const selectFields = (row: Record<string, unknown>, shape: Record<string, unknown>) => Object.fromEntries(Object.keys(shape).map(key => [key, row[key] ?? null]));
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
type EventRow = { id: number; operation_id: string; project_id: number; device_id: number; actor_id: number | null; request_id: string | null; source: string; action: string; before_json: string | null; after_json: string | null; created_at: string };
const dto = (row: EventRow): DeviceAuditEvent => ({ id: row.id, operationId: row.operation_id, projectId: row.project_id, deviceId: row.device_id, actorId: row.actor_id, requestId: row.request_id, source: row.source, action: row.action, before: row.before_json ? JSON.parse(row.before_json) as AuditSnapshot : null, after: row.after_json ? JSON.parse(row.after_json) as AuditSnapshot : null, createdAt: row.created_at });

export class DeviceAudit {
  constructor(private readonly database: Sequelize) {}
  private select<T extends object>(sql: string, replacements: Record<string, unknown>, transaction: Transaction) { return this.database.query<T>(sql, { replacements, transaction, type: QueryTypes.SELECT }); }
  // Pre-013 fixtures and legacy rehearsal calls retain their old contract. Runtime
  // readiness requires 013, so a production write cannot bypass the new journal.
  async available(transaction: Transaction) { return (await this.select("SELECT version FROM schema_migrations WHERE version=13", {}, transaction)).length > 0; }
  async capture(projectId: number, deviceId: number, transaction: Transaction): Promise<AuditSnapshot | null> {
    const [device] = await this.select<Record<string, unknown>>('SELECT * FROM device_references WHERE project_id=:projectId AND id=:deviceId', { projectId, deviceId }, transaction);
    if (!device) return null;
    const [kip] = await this.select<Record<string, unknown>>('SELECT * FROM kips WHERE deviceReferenceId=:deviceId', { deviceId }, transaction), [zra] = await this.select<Record<string, unknown>>('SELECT * FROM zras WHERE deviceReferenceId=:deviceId', { deviceId }, transaction);
    const signals = await this.select<AuditSnapshot['signals'][number]>('SELECT signalId,count,source FROM device_signals WHERE project_id=:projectId AND deviceReferenceId=:deviceId ORDER BY signalId', { projectId, deviceId }, transaction);
    const overrides = await this.select<{ signalId: number }>('SELECT signalId FROM device_signal_overrides WHERE deviceReferenceId=:deviceId ORDER BY signalId', { deviceId }, transaction);
    const templatesAvailable=(await this.select("SELECT name FROM sqlite_master WHERE type='table' AND name='device_template_bindings'",{},transaction)).length>0;
    const [template]=templatesAvailable?await this.select<NonNullable<AuditSnapshot['template']>>('SELECT v.template_id AS templateId,v.id AS versionId,v.version_number AS versionNumber,t.name AS templateName FROM device_template_bindings b JOIN device_template_versions v ON v.id=b.version_id AND v.project_id=b.project_id JOIN device_templates t ON t.id=v.template_id AND t.project_id=v.project_id WHERE b.project_id=:projectId AND b.device_id=:deviceId',{projectId,deviceId},transaction):[];
    const instancesAvailable=(await this.select("SELECT name FROM sqlite_master WHERE type='table' AND name='signal_instances'",{},transaction)).length>0;
    const signalInstances=instancesAvailable?await this.select<NonNullable<AuditSnapshot['signalInstances']>[number]>('SELECT id,signal_id signalId,io_type ioType,name,purpose,nature,electrical_interface electricalInterface,measure_unit measureUnit,range_text rangeText,range_min rangeMin,range_max rangeMax,plc,review,reviewed_by reviewedBy,reviewed_at reviewedAt,created_by createdBy,created_at createdAt,updated_at updatedAt FROM signal_instances WHERE project_id=:projectId AND device_id=:deviceId ORDER BY id',{projectId,deviceId},transaction):[];
    const ioAssignments=await captureIoAssignments(this.database,projectId,deviceId,transaction);
    return { ...(ioAssignments!==undefined?{ioAssignments}:{}),device: selectFields(device, deviceShape), kip: kip ? selectFields(kip, kipShape) : null, zra: zra ? selectFields(zra, zraShape) : null, signals, overrides: overrides.map(row => row.signalId), updatedAt: device.updatedAt as string | null,...(instancesAvailable?{signalInstances}:{}),...(templatesAvailable?{template:template??null}:{}) };
  }
  async record(projectId: number, deviceId: number, before: AuditSnapshot | null, action: string, context: AuditContext, transaction: Transaction) {
    if (!await this.available(transaction)) return;
    const after = await this.capture(projectId, deviceId, transaction);
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    await this.database.query(`INSERT INTO device_audit_events(operation_id,project_id,device_id,actor_id,request_id,source,action,before_json,after_json,created_at) VALUES(:operationId,:projectId,:deviceId,:actorId,:requestId,:source,:action,:before,:after,:createdAt)`, { replacements: { operationId: context.operationId, projectId, deviceId, actorId: context.actorId ?? null, requestId: context.requestId ?? null, source: context.source ?? 'system', action, before: before ? JSON.stringify(before) : null, after: after ? JSON.stringify(after) : null, createdAt: new Date().toISOString() }, transaction });
  }
  private async project(projectId: number, transaction: Transaction) {
    if (!(await this.select('SELECT id FROM projects WHERE id=:projectId', { projectId }, transaction)).length) throw new ApiError(404, 'PROJECT_NOT_FOUND', 'Проект не найден');
    if (!await this.available(transaction)) throw new ApiError(503, 'MIGRATION_REQUIRED', 'История изменений требует миграции 013');
  }
  async list(projectId: number, deviceId: number, limit = 20, offset = 0): Promise<DeviceAuditPage> {
    return this.database.transaction(async transaction => {
      await this.project(projectId, transaction);
      const replacements = { projectId, deviceId, limit, offset };
      const [total] = await this.select<{ total: number }>('SELECT COUNT(*) AS total FROM device_audit_events WHERE project_id=:projectId AND device_id=:deviceId', replacements, transaction);
      // Deleted devices retain their history; a foreign ID never reveals events.
      if (!total.total && !await this.capture(projectId, deviceId, transaction)) throw new ApiError(404, 'DEVICE_NOT_FOUND', 'Устройство не найдено в выбранном проекте');
      const rows = await this.select<EventRow>('SELECT * FROM device_audit_events WHERE project_id=:projectId AND device_id=:deviceId ORDER BY id DESC LIMIT :limit OFFSET :offset', replacements, transaction);
      return { items: rows.map(dto), total: total.total, limit, offset };
    });
  }
  async inverse(projectId: number, operationId: string, transaction: Transaction): Promise<AuditInversePreview> {
    await this.project(projectId, transaction);
    if ((await this.select('SELECT id FROM device_audit_events WHERE project_id=:projectId AND action=:action LIMIT 1', { projectId, action: `inverse:${operationId}` }, transaction)).length) throw new ApiError(409, 'AUDIT_ALREADY_REVERSED', 'Эта операция уже восстановлена');
    const events = (await this.select<EventRow>('SELECT * FROM device_audit_events WHERE project_id=:projectId AND operation_id=:operationId ORDER BY id', { projectId, operationId }, transaction)).map(dto);
    if (!events.length) throw new ApiError(404, 'AUDIT_OPERATION_NOT_FOUND', 'Операция не найдена в выбранном проекте');
    if (events.some(event => event.action !== 'batch' || !event.before || !event.after)) throw new ApiError(409, 'AUDIT_NOT_REVERSIBLE', 'Обратное применение доступно для массового изменения полей');
    const currentSnapshots: AuditSnapshot[] = [], items: AuditInversePreview['items'] = [];
    for (const event of events) {
      const current = await this.capture(projectId, event.deviceId, transaction);
      if (!current) throw new ApiError(409, 'AUDIT_DEVICE_REMOVED', 'Устройство операции удалено. Восстановление невозможно');
      const fields: AuditInversePreview['items'][number]['fields'] = [];
      for (const scope of ['device', 'kip', 'zra'] as const) for (const field of Object.keys(event.after![scope] ?? {})) {
        const before = event.before![scope]?.[field] ?? null, after = event.after![scope]?.[field] ?? null, now = current[scope]?.[field] ?? null;
        if (JSON.stringify(before) === JSON.stringify(after)) continue;
        if (JSON.stringify(now) !== JSON.stringify(after)) throw new ApiError(409, 'AUDIT_FIELD_CHANGED', `Поле ${field} позиции ${current.device.posDesignation} изменено после исходной операции`);
        fields.push({ scope, field, current: now, restore: before });
      }
      if (!fields.length) throw new ApiError(409, 'AUDIT_NOT_REVERSIBLE', 'В операции нет полей для восстановления');
      currentSnapshots.push(current); items.push({ deviceId: event.deviceId, designation: String(current.device.posDesignation), fields });
    }
    return { operationId, items, total: items.length, previewToken: hash({ projectId, operationId, items, currentSnapshots }) };
  }
}
