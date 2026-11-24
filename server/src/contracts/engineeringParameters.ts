import { z } from 'zod';
import { numericId } from './devices';
import { engineeringRangeSubjectSchema, engineeringUnitSchema, type EngineeringRangePreview, type EngineeringRangeSource, type EngineeringRangeValue } from './engineeringQuantities';

export const engineeringSubjectSchema = z.discriminatedUnion('kind', [
  ...engineeringRangeSubjectSchema.options,
  z.object({ kind: z.literal('zra'), id: numericId }).strict(),
]);
export type EngineeringSubject = z.infer<typeof engineeringSubjectSchema>;

const requestKey = z.uuid().transform(value => value.toLowerCase());
const note = z.string().trim().min(1).max(2000);
const nominal = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const nominalPair = z.object({ dn: nominal.nullable(), pn: nominal.nullable() }).strict();

export const confirmEngineeringParameterSchema = z.object({
  requestKey, sourceToken: z.string().regex(/^[a-f0-9]{64}$/),
  expectedRevision: z.number().int().nonnegative(),
  decision: z.discriminatedUnion('method', [
    z.object({ method: z.literal('candidate') }).strict(),
    z.object({ method: z.literal('manual_range'), min: z.number(), max: z.number(), unit: engineeringUnitSchema, note }).strict(),
    nominalPair.extend({ method: z.literal('manual_nominals'), note })
      .refine(value => value.dn !== null || value.pn !== null, 'Укажите DN или PN'),
  ]),
}).strict();

export type ConfirmEngineeringParameter = z.infer<typeof confirmEngineeringParameterSchema>;

type NominalPreview =
  | { status: 'candidate'; original: string; value: number }
  | { status: 'missing' | 'unqualified' | 'ambiguous'; original: string | null };
type NominalSource = { kind: 'nominals'; dnText: string | null; pnText: string | null };
type RangeSource = { kind: 'range' } & EngineeringRangeSource;

export type EngineeringSource = RangeSource | NominalSource;
export type EngineeringParameterPreview = ({ kind: 'range' } & EngineeringRangePreview)
  | { kind: 'nominals'; dn: NominalPreview; pn: NominalPreview; source: NominalSource };
export type EngineeringParameterValue = ({ kind: 'range' } & EngineeringRangeValue)
  | ({ kind: 'nominals' } & z.infer<typeof nominalPair>);

export interface EngineeringParameterRevision {
  id: string;
  revision: number;
  source: EngineeringSource;
  value: EngineeringParameterValue;
  method: 'candidate' | 'manual' | 'copied';
  note: string | null;
  actorId: number;
  recordedAt: string;
}

export interface EngineeringParameterState {
  subject: EngineeringSubject;
  label: string;
  sourceToken: string;
  preview: EngineeringParameterPreview;
  state: 'not_confirmed' | 'confirmed' | 'stale' | 'needs_review';
  record: EngineeringParameterRevision | null;
}

export type SignalRangeReference = {
  id: string; deviceId: number; label: string; ioType: 'AI' | 'AO' | 'DI' | 'DO';
  range: { id: string; state: EngineeringParameterState['state']; value: EngineeringRangeValue } | null;
};

const qualifiedDn = /^(?:DN|ДУ)\s*([0-9]+)$/iu;
const qualifiedPn = /^PN\s*([0-9]+)$/i;
function previewNominal(original: string | null, pattern: RegExp): NominalPreview {
  const text = original?.trim();
  if (!text || /^[-–—]$/.test(text)) return { status: 'missing', original };
  const match = pattern.exec(text);
  if (match !== null && original !== null) {
    const parsed = nominal.safeParse(Number(match[1]));
    if (parsed.success) return { status: 'candidate', original, value: parsed.data };
  }
  return { status: /^[0-9]+$/.test(text) ? 'unqualified' : 'ambiguous', original };
}

export function previewValveNominals(dnText: string | null, pnText: string | null): EngineeringParameterPreview {
  return {
    kind: 'nominals', source: { kind: 'nominals', dnText, pnText },
    dn: previewNominal(dnText, qualifiedDn), pn: previewNominal(pnText, qualifiedPn),
  };
}

type NominalMatch = 'same' | 'different' | 'unknown';
export type EngineeringParameterComparison =
  | { status: 'unconfirmed'; leftState: EngineeringParameterState['state']; rightState: EngineeringParameterState['state'] }
  | { status: 'incompatible' }
  | { status: 'range'; relation: 'equal' | 'contains' | 'within' | 'overlap' | 'disjoint'; quantity: EngineeringRangeValue['quantity']; siUnit: EngineeringRangeValue['siUnit'] }
  | { status: 'nominals'; dn: NominalMatch; pn: NominalMatch };

const compareBound = (left: number, right: number): number => {
  if (left === right) return 0;
  const relativePrecision = Number.EPSILON * Math.max(Math.abs(left), Math.abs(right)) * 4;
  return Math.abs(left - right) <= relativePrecision ? 0 : left < right ? -1 : 1;
};
const compareNominal = (left: number | null, right: number | null): NominalMatch =>
  left === null || right === null ? 'unknown' : left === right ? 'same' : 'different';

export function compareEngineeringParameters(left: EngineeringParameterState, right: EngineeringParameterState): EngineeringParameterComparison {
  if (left.state !== 'confirmed' || right.state !== 'confirmed' || !left.record || !right.record) {
    return { status: 'unconfirmed', leftState: left.state, rightState: right.state };
  }
  const a = left.record.value, b = right.record.value;
  if (a.kind === 'nominals' && b.kind === 'nominals') {
    return { status: 'nominals', dn: compareNominal(a.dn, b.dn), pn: compareNominal(a.pn, b.pn) };
  }
  if (a.kind !== 'range' || b.kind !== 'range' || a.quantity !== b.quantity || a.siUnit !== b.siUnit) return { status: 'incompatible' };
  const start = compareBound(a.siMin, b.siMin), end = compareBound(a.siMax, b.siMax);
  if (start === 0 && end === 0) return { status: 'range', relation: 'equal', quantity: a.quantity, siUnit: a.siUnit };
  const relation = start <= 0 && end >= 0 ? 'contains' : start >= 0 && end <= 0 ? 'within'
    : compareBound(a.siMax, b.siMin) >= 0 && compareBound(b.siMax, a.siMin) >= 0 ? 'overlap' : 'disjoint';
  return { status: 'range', relation, quantity: a.quantity, siUnit: a.siUnit };
}
