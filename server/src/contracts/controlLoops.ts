import { z } from 'zod';
import { numericId } from './devices';
import { engineeringUnitSchema } from './engineeringQuantities';
import type { SignalRangeReference } from './engineeringParameters';

const text = (max: number) => z.string().trim().min(1).max(max);
export const controlLoopIdSchema = z.uuid().toLowerCase();

const conditionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('state'), signalId: controlLoopIdSchema, value: z.boolean() }).strict(),
  z.object({ kind: z.literal('threshold'), signalId: controlLoopIdSchema,
    operator: z.enum(['lt', 'lte', 'eq', 'gte', 'gt']), value: z.number(), unit: engineeringUnitSchema }).strict(),
]);
const actionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('state'), signalId: controlLoopIdSchema, value: z.boolean() }).strict(),
  z.object({ kind: z.literal('value'), signalId: controlLoopIdSchema, value: z.number(), unit: engineeringUnitSchema }).strict(),
  z.object({ kind: z.literal('notify'), message: text(1000) }).strict(),
]);

const ruleSchema = z.object({
  id: controlLoopIdSchema,
  kind: z.enum(['setpoint', 'alarm', 'interlock']),
  name: text(255), mode: text(100).nullable(),
  delayMs: z.number().int().nonnegative().safe(), reset: z.enum(['manual', 'condition_cleared']).nullable(),
  condition: conditionSchema, action: actionSchema.nullable(),
}).strict().superRefine((rule, context) => {
  if (rule.kind === 'setpoint') {
    if (rule.condition.kind !== 'threshold' || rule.condition.operator !== 'eq') {
      context.addIssue({ code: 'custom', path: ['condition'], message: 'Укажите числовое значение уставки' });
    }
    if (rule.action !== null || rule.delayMs !== 0 || rule.reset !== null) {
      context.addIssue({ code: 'custom', path: ['action'], message: 'Для значения уставки действие, задержка и сброс не задаются' });
    }
  } else if (rule.action === null || rule.reset === null) {
    context.addIssue({ code: 'custom', path: [rule.action === null ? 'action' : 'reset'], message: 'Укажите действие и способ сброса' });
  }
});

function unique<T>(values: readonly T[]): boolean {
  return new Set(values).size === values.length;
}

export const controlLoopContentSchema = z.object({
  name: text(255),
  source: z.object({ title: text(500), revision: text(100), documentVersionId: numericId.nullable() }).strict(),
  deviceIds: z.array(numericId).max(100).refine(unique, 'Устройство указано повторно'),
  signalIds: z.array(controlLoopIdSchema).max(300).refine(unique, 'Сигнал указан повторно'),
  rules: z.array(ruleSchema).max(300),
}).strict().superRefine((content, context) => {
  if (!unique(content.rules.map(rule => rule.id))) {
    context.addIssue({ code: 'custom', path: ['rules'], message: 'Строки матрицы должны иметь разные идентификаторы' });
  }
  const signalIds = new Set(content.signalIds);
  for (const [index, rule] of content.rules.entries()) {
    if (!signalIds.has(rule.condition.signalId)) {
      context.addIssue({ code: 'custom', path: ['rules', index, 'condition', 'signalId'], message: 'Добавьте сигнал условия в контур' });
    }
    if (rule.action && rule.action.kind !== 'notify' && !signalIds.has(rule.action.signalId)) {
      context.addIssue({ code: 'custom', path: ['rules', index, 'action', 'signalId'], message: 'Добавьте сигнал действия в контур' });
    }
  }
});

export type ControlLoopRule = z.infer<typeof ruleSchema>;
export type ControlLoopContent = z.infer<typeof controlLoopContentSchema>;

export type ControlLoopIssue = {
  code: 'signal_missing' | 'device_missing' | 'source_missing' | 'no_signals' | 'no_rules'
    | 'signal_type_mismatch' | 'range_unconfirmed' | 'range_changed' | 'value_invalid'
    | 'unit_incompatible' | 'outside_range' | 'opposing_commands' | 'copied_reference_missing';
  label?: string;
  ruleId?: string;
  otherRuleId?: string;
  signalId?: string;
  deviceId?: number;
  field?: 'condition' | 'action';
};

const version = z.number().int().positive().safe();
const requestKey = controlLoopIdSchema;
export const controlLoopCreateSchema = z.object({
  code: text(120), requestKey, content: controlLoopContentSchema,
}).strict();
export const controlLoopSaveSchema = z.object({
  expectedVersion: version, requestKey, content: controlLoopContentSchema,
}).strict();
export const controlLoopReviewSchema = z.object({
  expectedVersion: version, requestKey, checkToken: z.string().regex(/^[a-f0-9]{64}$/), note: text(2000),
}).strict();
export const controlLoopVersionSchema = z.coerce.number().int().positive().safe();
export const controlLoopListSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().nonnegative().safe().default(0),
  q: z.string().trim().max(120).default(''),
}).strict();

export type CreateControlLoop = z.infer<typeof controlLoopCreateSchema>;
export type SaveControlLoop = z.infer<typeof controlLoopSaveSchema>;
export type ReviewControlLoop = z.infer<typeof controlLoopReviewSchema>;
export type ListControlLoops = z.infer<typeof controlLoopListSchema>;

export type ControlLoopReferences = {
  devices: Array<{ id: number; label: string }>;
  signals: SignalRangeReference[];
  source: { id: number; documentId: number; label: string; number: number } | null;
  unlinked?: string[];
  unlinkedSignals?: Array<{ id: string; label: string }>;
};
export type ControlLoopVersion = {
  id: string; loopId: string; projectId: number; code: string; version: number;
  content: ControlLoopContent; references: ControlLoopReferences; actorId: number; createdAt: string;
};
export type ControlLoopReview = {
  id: string; loopId: string; version: number; checkToken: string; note: string; actorId: number; reviewedAt: string;
};
export type ControlLoopDetail = {
  revision: ControlLoopVersion; issues: ControlLoopIssue[]; checkToken: string; review: ControlLoopReview | null;
};
export type ControlLoopHistory = { revision: ControlLoopVersion; reviews: ControlLoopReview[] };
export type ControlLoopSummary = { id: string; code: string; name: string; version: number; createdAt: string };
export type ControlLoopVersionSummary = Pick<ControlLoopVersion, 'id'|'version'|'actorId'|'createdAt'>;

export const controlLoopRuleLabels = { setpoint: 'Уставка', alarm: 'Сигнализация', interlock: 'Блокировка' } as const;
export const controlLoopOperatorLabels = { lt: '<', lte: '≤', eq: '=', gte: '≥', gt: '>' } as const;
export const controlLoopResetLabels = { manual: 'Вручную', condition_cleared: 'При снятии условия' } as const;
