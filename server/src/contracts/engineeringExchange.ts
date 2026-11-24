import { z } from 'zod';
import type { Page, SignalCounts } from './devices';
import { revisionIdSchema } from './revisions';
import type { SignalReview } from './signalInstances';

export const exchangeSourceSchema = z.object({ revisionId: revisionIdSchema.optional() }).strict();
export const exchangeSettingsSchema = exchangeSourceSchema.extend({
  controllerId: z.uuid(),
  family: z.enum(['s7_1200', 's7_1500']),
  wordType: z.enum(['INT', 'UINT', 'WORD']),
  dwordType: z.enum(['REAL', 'DINT', 'UDINT', 'DWORD']),
});
const pageFields = {
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().nonnegative().safe().default(0),
};
export const exchangeOptionsSchema = exchangeSourceSchema.extend(pageFields);
export const exchangePreviewSchema = exchangeSettingsSchema.extend(pageFields);
export const exchangeFormatSchema = z.enum(['eplan', 'tia', 'masterscada']);
export const exchangeFileSchema = exchangeSettingsSchema.extend({
  format: exchangeFormatSchema,
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  allowPartial: z.enum(['true', 'false']).default('false').transform(value => value === 'true'),
});

export type ExchangeSettings = z.infer<typeof exchangeSettingsSchema>;
export type ExchangeFormat = z.infer<typeof exchangeFormatSchema>;
export type ExchangeType = 'BOOL' | ExchangeSettings['wordType'] | ExchangeSettings['dwordType'];
export type ExchangeFileInput = z.infer<typeof exchangeFileSchema>;
export type ExchangePreviewInput = z.infer<typeof exchangePreviewSchema>;
export type ExchangeOptionsInput = z.infer<typeof exchangeOptionsSchema>;
export type ExchangeIssue = 'missing_address' | 'invalid_address' | 'direction' | 'range' | 'overlap';
export interface ExchangeController { id: string; name: string; model: string | null; cabinet: string }
export interface ExchangeProject { id: number; code: string; name: string }
export interface ExchangeRevision { id: string; number: number; name: string; snapshotSha256: string }
export interface ExchangeAssignment {
  controllerId: string; instanceId: string; deviceId: number; designation: string; signalName: string;
  type: keyof SignalCounts; address: string | null; review: SignalReview;
}
export interface ExchangeRow extends ExchangeAssignment {
  tag: string; logicalAddress: string | null; dataType: ExchangeType | null; issue: ExchangeIssue | null;
}
export interface ExchangePreview extends Page<ExchangeRow> {
  project: ExchangeProject; revision: ExchangeRevision | null; controller: ExchangeController;
  exportable: number; excluded: number; unreviewed: number; projectUnassigned: number; fingerprint: string;
}
export interface ExchangeOptions extends Page<ExchangeController> {
  project: ExchangeProject; revision: ExchangeRevision | null; projectUnassigned: number;
}
export const exchangeIssueLabels: Record<ExchangeIssue, string> = {
  missing_address: 'Адрес не задан',
  invalid_address: 'Формат адреса или разрядность не поддерживается',
  direction: 'Адрес не соответствует направлению сигнала',
  range: 'Адрес за пределами диапазона CPU',
  overlap: 'Адрес перекрывается с другим сигналом',
};
