import { z } from 'zod';
import { dataCategory, deviceLabels, kipLabels, zraLabels } from './devices';

export const qualityFieldLabels: Record<string, string> = Object.fromEntries([
  ...Object.entries(deviceLabels).filter(([key]) => key !== 'parentDeviceReferenceId').map(([key, label]) => [`device.${key}`, label]),
  ...Object.entries(kipLabels).map(([key, label]) => [`kip.${key}`, `КИП · ${label}`]),
  ...Object.entries(zraLabels).map(([key, label]) => [`zra.${key}`, `ЗРА · ${label}`]),
]);
const field = z.string().refine(value => value in qualityFieldLabels, 'Неизвестное инженерное поле');
const common = {
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/), name: z.string().trim().min(1).max(255),
  severity: z.enum(['error', 'warning']), enabled: z.boolean(),
  categories: z.array(dataCategory).min(1).max(3), deviceTypes: z.array(z.string().trim().min(1).max(255)).max(100).default([]),
};
export const qualityRuleSchema = z.discriminatedUnion('kind', [
  z.object({ ...common, kind: z.literal('required_field'), field }).strict(),
  z.object({ ...common, kind: z.literal('fields_equal'), field, otherField: field }).strict(),
  z.object({ ...common, kind: z.literal('signals_required') }).strict(),
  z.object({ ...common, kind: z.literal('category_known') }).strict(),
  z.object({ ...common, kind: z.literal('documents_required') }).strict(),
]);
export const qualityRulesSchema = z.array(qualityRuleSchema).max(100).refine(rules => new Set(rules.map(rule => rule.id)).size === rules.length, 'ID правил не должны повторяться');
export const qualityPolicySchema = z.object({ rules: qualityRulesSchema, expectedUpdatedAt: z.string().nullable() }).strict();
export const qualityExclusionSchema = z.object({ ruleId: common.id, reason: z.string().trim().min(1).max(2000) }).strict();
export type QualityRule = z.infer<typeof qualityRuleSchema>;
export interface QualityPolicy { rules: QualityRule[]; updatedAt: string | null }
export interface QualityIssue {
  deviceId: number; designation: string; ruleId: string; ruleName: string; severity: 'error' | 'warning';
  message: string; excluded: boolean; exclusionReason: string | null;
}
export interface QualityReport {
  projectId: number; checkedAt: string; fingerprint: string; policyUpdatedAt: string | null;
  devices: number; checkedDevices: number; devicesWithIssues: number; errors: number; warnings: number; exclusions: number;
  issues: QualityIssue[]; total: number; limit: number; offset: number; enabledRules: number;
}
export const defaultQualityRules: QualityRule[] = [
  { id: 'category-known', name: 'Категория устройства определена', kind: 'category_known', severity: 'warning', enabled: true, categories: ['kip', 'zra', 'unknown'], deviceTypes: [] },
  { id: 'signals-present', name: 'Есть назначения сигналов', kind: 'signals_required', severity: 'warning', enabled: true, categories: ['kip', 'zra'], deviceTypes: [] },
  { id: 'documents-present', name: 'Есть документация устройства', kind: 'documents_required', severity: 'warning', enabled: false, categories: ['kip', 'zra'], deviceTypes: [] },
];
