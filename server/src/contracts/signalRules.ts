import { z } from 'zod';
import { dataCategory, selectedDeviceIds } from './devices';
import { engineeringConditionsSchema } from './deviceFilters';
import { templateSignalsSchema } from './deviceTemplates';

export const signalRuleSchema = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/), name: z.string().trim().min(1).max(255),
  enabled: z.boolean(), categories: z.array(dataCategory).min(1).max(3).refine(values => new Set(values).size === values.length, 'Категории не должны повторяться'),
  deviceTypes: z.array(z.string().trim().min(1).max(255)).max(100).default([]),
  conditions: engineeringConditionsSchema.default([]),
  signals: templateSignalsSchema.refine(values => values.length > 0, 'Добавьте хотя бы один сигнал'),
}).strict();
export const signalRulesSchema = z.array(signalRuleSchema).max(100).refine(rules => new Set(rules.map(rule => rule.id)).size === rules.length, 'ID правил не должны повторяться');
export const signalRulePolicySchema = z.object({ rules: signalRulesSchema, expectedUpdatedAt: z.string().nullable() }).strict();
export const signalRulePreviewSchema = z.object({ deviceIds: selectedDeviceIds }).strict();
export const signalRuleApplySchema = signalRulePreviewSchema.extend({ previewToken: z.string().regex(/^[a-f0-9]{64}$/), requestKey: z.string().uuid().overwrite(value=>value.toLowerCase()) });
export type SignalRule = z.infer<typeof signalRuleSchema>;
export interface SignalRulePolicy { rules: SignalRule[]; updatedAt: string | null }
export interface SignalRulePreview {
  previewToken: string; policyUpdatedAt: string | null; total: number; affected: number; conflicts: number;
  items: Array<{
    deviceId: number; designation: string; matchedRules: Array<{ id: string; name: string }>;
    signals: Array<{
      signalId: number; name: string; type: string; before: number | null; after: number | null;
      ruleIds: string[]; disposition: 'create' | 'update' | 'remove' | 'unchanged' | 'manual' | 'excluded' | 'protected' | 'conflict';
      reason: string | null;
    }>;
  }>;
}
