import { z } from 'zod';
import { dataCategory, devicePatchSchema, deviceShape, kipPatchSchema, numericId, selectedDeviceIds, zraPatchSchema } from './devices';
import { deviceDocumentSchema } from './deviceDocuments';

export const templateSignalSchema = z.object({ signalId: numericId, count: z.number().int().min(1).max(1000000) }).strict();
export const templateSignalsSchema = z.array(templateSignalSchema).max(100).refine(items => new Set(items.map(item => item.signalId)).size === items.length, 'Сигнал не должен повторяться в наборе');
const templateDeviceSchema = devicePatchSchema.omit({ posDesignation: true, parentDeviceReferenceId: true }).extend({ deviceType: deviceShape.deviceType, dataCategory });
export const templateContentSchema = z.object({
  device: templateDeviceSchema, kip: kipPatchSchema.optional(), zra: zraPatchSchema.optional(),
  signals: templateSignalsSchema.default([]),
  documents: z.array(deviceDocumentSchema).max(100).default([]),
}).strict().superRefine((content, ctx) => {
  for (const category of ['kip', 'zra'] as const) if (content[category] !== undefined && content.device.dataCategory !== category) ctx.addIssue({ code: 'custom', path: [category], message: 'Параметры не соответствуют категории шаблона' });
  const identities = content.documents.map(item => JSON.stringify([item.documentId, item.versionId, item.role, item.page]));
  if (new Set(identities).size !== identities.length) ctx.addIssue({ code: 'custom', path: ['documents'], message: 'Связь документа не должна повторяться' });
});
const versionFields = {
  name: z.string().trim().min(1).max(255),
  description: z.string().max(5000).nullable().default(null),
  changeComment: z.string().trim().max(2000).nullable().default(null),
  content: templateContentSchema,
};
export const createTemplateSchema = z.object(versionFields).strict();
export const publishTemplateVersionSchema = z.object({ ...versionFields, expectedLatestVersionId: numericId }).strict();
export const templateArchiveSchema = z.object({ archived: z.boolean(), expectedUpdatedAt: z.string() }).strict();
export const templateDesignationsSchema = z.array(deviceShape.posDesignation).min(1).max(500).refine(items => new Set(items).size === items.length, 'Обозначения не должны повторяться');
export const templateCreatePreviewSchema = z.object({ versionId: numericId, designations: templateDesignationsSchema }).strict();
const applyFields = { previewToken: z.string().regex(/^[a-f0-9]{64}$/), requestKey: z.string().uuid().overwrite(value=>value.toLowerCase()) };
export const templateCreateApplySchema = templateCreatePreviewSchema.extend(applyFields);
export const templateUpdatePreviewSchema = z.object({
  versionId: numericId, deviceIds: selectedDeviceIds,
  clearPreviousParameters: z.boolean().default(false),
  preserveEditedParameters: z.boolean().default(true),
}).strict();
export const templateUpdateApplySchema = templateUpdatePreviewSchema.extend(applyFields);

export const designationRangeSchema = z.object({
  prefix: z.string().max(200).default(''), suffix: z.string().max(200).default(''),
  start: z.string().regex(/^\d{1,12}$/, 'Начало ряда — целое неотрицательное число'),
  end: z.string().regex(/^\d{1,12}$/, 'Конец ряда — целое неотрицательное число'),
  padding: z.number().int().min(1).max(12).optional(),
}).strict().superRefine((range, ctx) => {
  if (!/^\d{1,12}$/.test(range.start) || !/^\d{1,12}$/.test(range.end)) return;
  const count = Number(range.end) - Number(range.start) + 1;
  if (count < 1 || count > 500) ctx.addIssue({ code: 'custom', path: ['end'], message: 'Ряд должен содержать от 1 до 500 обозначений' });
  if (range.padding !== undefined && range.padding < range.start.length) ctx.addIssue({ code: 'custom', path: ['padding'], message: 'Разрядность не должна сокращать исходные ведущие нули' });
  if ((range.prefix + range.end.padStart(range.padding ?? range.start.length, '0') + range.suffix).trim().length > 255) ctx.addIssue({ code: 'custom', path: ['prefix'], message: 'Обозначение длиннее 255 символов' });
});
/** Pure browser-safe preview helper; no database values or implicit system code. */
export function designationRange(input: z.input<typeof designationRangeSchema>): string[] {
  const range = designationRangeSchema.parse(input), start = Number(range.start), end = Number(range.end), result: string[] = [];
  for (let value = start; value <= end; value += 1) result.push(range.prefix + value.toString().padStart(range.padding ?? range.start.length, '0') + range.suffix);
  return templateDesignationsSchema.parse(result);
}

export type TemplateContent = z.infer<typeof templateContentSchema>;
export type CreateTemplateInput = z.infer<typeof createTemplateSchema>;
export type PublishTemplateVersionInput = z.infer<typeof publishTemplateVersionSchema>;
export type TemplateCreatePreviewInput = z.infer<typeof templateCreatePreviewSchema>;
export type TemplateCreateApplyInput = z.infer<typeof templateCreateApplySchema>;
export type TemplateUpdatePreviewInput = z.infer<typeof templateUpdatePreviewSchema>;
export type TemplateUpdateApplyInput = z.infer<typeof templateUpdateApplySchema>;
export interface DeviceTemplate {
  id: number; projectId: number; name: string; description: string | null;
  archived: boolean; latestVersionId: number; versionCount: number; instances: number;
  createdBy: number | null; createdAt: string; updatedAt: string;
}
export interface DeviceTemplateVersion {
  id: number; templateId: number; projectId: number; number: number;
  content: TemplateContent; changeComment: string | null; createdBy: number | null; createdAt: string;
  references: {
    signals: Array<{ id: number; name: string; type: string }>;
    documents: Array<{ id: number; name: string; resolvedVersionId: number | null; versionNumber: number | null; input: DeviceDocumentInput }>;
  };
}
type DeviceDocumentInput = import('./deviceDocuments').DeviceDocumentInput;
export interface TemplateInstance { deviceId: number; designation: string; deviceType: string; versionId: number; versionNumber: number }
export interface TemplateFieldDifference { scope: 'device' | 'kip' | 'zra'; field: string; before: unknown; after: unknown; preserved: boolean }
export interface TemplateSignalDifference { signalId: number; name: string; before: number | null; after: number | null; preserved: boolean; reason: string | null }
export interface TemplateDocumentDifference { documentId: number; documentName: string; versionNumber: number | null; versionId: number | null; role: import('./deviceDocuments').DeviceDocumentInput['role']; page: number | null; action: 'add' | 'remove' | 'keep' }
export interface TemplateUpdatePreview {
  previewToken: string; total: number; affected: number;
  items: Array<{ deviceId: number; designation: string; previousVersionId: number; previousVersionNumber: number; fields: TemplateFieldDifference[]; signals: TemplateSignalDifference[]; documents: TemplateDocumentDifference[]; categoryCleanupRequired: boolean }>;
}
export interface TemplateCreatePreview {
  previewToken: string; total: number; version: DeviceTemplateVersion;
  items: Array<{ designation: string; conflict: boolean }>;
}
export interface TemplateApplyResult { operationId: string; deviceIds: number[]; created: number; updated: number }
export interface DeviceTemplateBinding { templateId: number; versionId: number; versionNumber: number; templateName: string }
