import { z } from 'zod';
import { numericId } from './devices';
import type { SignalInstanceDto } from './signalInstances';

const id = z.uuid().toLowerCase();
const text = (length: number) => z.string().trim().min(1).max(length);
const version = z.number().int().positive().safe();
const outcome = z.enum(['passed', 'failed']);
const caseSchema = z.object({
  id,
  name: text(255),
  expected: text(4000),
  signalId: id.nullable(),
  circuitId: id.nullable(),
  requirement: z.object({ loopId: id, version, ruleId: id }).strict().nullable(),
}).strict();

export const commissioningStageSchema = z.enum(['fat', 'sat', 'commissioning']);
export const commissioningPlanContentSchema = z.object({
  name: text(255),
  releaseId: id,
  cases: z.array(caseSchema).min(1).max(500).refine(rows => new Set(rows.map(row => row.id)).size === rows.length,
    'Пункты испытаний должны иметь разные идентификаторы'),
}).strict();
export const commissioningCreateSchema = z.object({
  requestKey: id, stage: commissioningStageSchema, content: commissioningPlanContentSchema,
}).strict();
export const commissioningVersionSchema = z.object({
  requestKey: id, expectedVersion: version, content: commissioningPlanContentSchema,
}).strict();
export const commissioningAttemptSchema = z.object({
  requestKey: id, expectedVersion: version, expectedAttemptId: id.nullable(),
  outcome, actual: text(4000), performedAt: z.iso.datetime({ offset: true }),
  performerId: numericId, evidenceVersionId: numericId.nullable(), note: z.string().trim().max(4000).nullable(),
}).strict();

export type CommissioningPlanContent = z.infer<typeof commissioningPlanContentSchema>;
export type CommissioningAttemptReference = {
  id: string;
  sheetVersion: number;
  outcome: z.infer<typeof outcome>;
};
export type CommissioningCaseStatus =
  | { status: 'not_tested'; attempt: null }
  | { status: 'passed' | 'failed' | 'retest'; attempt: CommissioningAttemptReference };

export const commissioningIdSchema = id;
export const commissioningVersionNumber = z.coerce.number().int().positive().safe();
export const commissioningStatusSchema = z.enum(['not_tested', 'passed', 'failed', 'retest']);
export const commissioningPageSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().nonnegative().safe().default(0),
}).strict();
export const commissioningListSchema = commissioningPageSchema.extend({ stage: commissioningStageSchema.optional() });
export const commissioningDetailsSchema = z.object({ status: commissioningStatusSchema.optional() }).strict();
export const commissioningSignalSearchSchema = commissioningPageSchema.extend({ q: z.string().trim().max(255).default('') });

export type CommissioningStage = z.infer<typeof commissioningStageSchema>;
export type CommissioningCase = z.infer<typeof caseSchema>;
export type CreateCommissioning = z.infer<typeof commissioningCreateSchema>;
export type ReviseCommissioning = z.infer<typeof commissioningVersionSchema>;
export type RecordCommissioningAttempt = z.infer<typeof commissioningAttemptSchema>;
export type ListCommissioning = z.infer<typeof commissioningListSchema>;
export type CommissioningSignalSearch = z.infer<typeof commissioningSignalSearchSchema>;

export type CommissioningReleaseSignal = Pick<SignalInstanceDto, 'id' | 'designation' | 'name' | 'definitionName' | 'ioType'>;
export type CommissioningSheetSummary = {
  id: string; projectId: number; sheetId: string; stage: CommissioningStage; version: number; name: string;
  release: { id: string; name: string; number: number }; actorId: number; createdAt: string;
};
export type CommissioningAttemptDto = CommissioningAttemptReference & {
  sheetId: string; caseId: string; sequence: number; actual: string; performedAt: string;
  performer: { id: number; name: string };
  evidence: { id: number; documentId: number; name: string; versionNumber: number; filename: string; sha256: string | null } | null;
  note: string | null; actorId: number; recordedAt: string;
};
export type CommissioningCaseDto = {
  id: string;
  basis: {
    item: CommissioningCase;
    signal: CommissioningReleaseSignal | null;
    circuit: { id: string; label: string } | null;
    requirement: { loopId: string; version: number; code: string; rule: { id: string; name: string } } | null;
  };
  status: CommissioningCaseStatus['status'];
  attempt: CommissioningAttemptDto | null;
};
export type CommissioningSheetDto = CommissioningSheetSummary & { cases: CommissioningCaseDto[] };

export const commissioningStageLabels = { fat: 'FAT', sat: 'SAT', commissioning: 'Пусконаладка' } as const;
export const commissioningStatusLabels = {
  not_tested: 'Не проверено', passed: 'Прошло', failed: 'Не прошло', retest: 'Повторная проверка',
} as const;
