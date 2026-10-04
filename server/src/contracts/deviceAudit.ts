import { z } from 'zod';
import type { Page } from './devices';

export const auditApplySchema = z.object({ previewToken: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
export interface AuditSnapshot {
  device: Record<string, unknown>; kip: Record<string, unknown> | null; zra: Record<string, unknown> | null;
  signals: Array<{ signalId: number; count: number; source: string }>; overrides: number[]; updatedAt: string | null;
  ioAssignments?: import('./ioPlacement').ChannelAssignmentDto[];
  signalInstances?: Array<Omit<import('./signalInstances').SignalInstanceDto,'projectId'|'deviceId'|'designation'|'definitionName'>>;
  template?: import('./deviceTemplates').DeviceTemplateBinding | null;
}
export interface DeviceAuditEvent {
  id: number; operationId: string; projectId: number; deviceId: number; actorId: number | null;
  requestId: string | null; source: string; action: string; before: AuditSnapshot | null; after: AuditSnapshot | null; createdAt: string;
}
export type DeviceAuditPage = Page<DeviceAuditEvent>;
export interface AuditInversePreview {
  operationId: string; previewToken: string; total: number;
  items: Array<{ deviceId: number; designation: string; fields: Array<{ scope: 'device' | 'kip' | 'zra'; field: string; current: unknown; restore: unknown }> }>;
}
export const auditActionLabels: Record<string, string> = { create: 'Создание', update: 'Редактирование', remove: 'Удаление', assign: 'Назначение сигнала', unassign: 'Исключение сигнала', batch: 'Массовое изменение', autoAssign: 'Автоматическое назначение', importCreate: 'Импорт · создание', importUpdate: 'Импорт · обновление', detachParent: 'Удаление связи с родителем', templateCreate: 'Шаблон · создание', templateUpdate: 'Шаблон · обновление', signalRules: 'Правила сигналов', signalDetail: 'Сигнал · детализация', signalInstanceEdit: 'Сигнал · параметры', signalInstanceReview: 'Сигнал · проверка', signalUndetail: 'Сигнал · количественный учёт',ioAssign:'Канал · назначение',ioMove:'Канал · перенос',ioUnassign:'Канал · освобождение',ioPin:'Канал · закрепление' };
