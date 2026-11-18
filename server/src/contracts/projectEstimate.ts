import { z } from 'zod';

const key = z.string().regex(/^[a-f0-9]{64}$/);
const label = z.string().trim().min(1).max(255);
const manualId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
export const estimatePriceSchema = z.object({
  unitMinor: z.number().int().nonnegative().safe(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  vat: z.enum(['included', 'excluded', 'unknown']),
  date: z.iso.date(),
  source: label,
  conditions: z.string().trim().max(2000),
}).strict();
export type EstimatePrice = z.output<typeof estimatePriceSchema>;
const quantity = z.number().finite().nonnegative().max(1_000_000_000);
const manualLine = { id: manualId, name: label, quantity, price: estimatePriceSchema.nullable() };
const materials = z.object({
  key, price: estimatePriceSchema.nullable(),
  reserveBasisPoints: z.number().int().min(0).max(10000),
  roundWhole: z.boolean(),
}).strict();
export const projectEstimateSchema = z.object({
  name: label,
  materials: z.array(materials).max(30000),
  excludedMaterials: z.array(key).max(30000).default([]),
  extras: z.array(z.object(manualLine).strict()).max(1000),
  labor: z.array(z.object({ ...manualLine, kind: z.enum(['assembly', 'engineering', 'commissioning']) }).strict()).max(1000),
}).strict().superRefine((input, context) => {
  const check = (values: string[], field: string) => {
    if (new Set(values).size !== values.length) context.addIssue({ code: 'custom', path: [field], message: 'Строки не должны повторяться' });
  };
  check(input.materials.map(item => item.key), 'materials');
  check(input.excludedMaterials, 'excludedMaterials');
  check([...input.extras, ...input.labor].map(item => item.id), 'extras');
  const excluded = new Set(input.excludedMaterials);
  if (input.materials.some(item => excluded.has(item.key))) context.addIssue({ code: 'custom', path: ['excludedMaterials'], message: 'Исключённую строку нельзя одновременно оценивать' });
});
export const compareEstimatesSchema = z.object({ before: projectEstimateSchema, after: projectEstimateSchema }).strict();
export type ProjectEstimateInput = z.input<typeof projectEstimateSchema>;
export type EstimateKind = 'materials' | 'reserve' | 'extra' | 'assembly' | 'engineering' | 'commissioning';
export interface EstimateLine {
  key: string;
  kind: EstimateKind;
  name: string;
  quantity: number | null;
  exactQuantity: string | null;
  article?: string | null;
  execution?: string | null;
  price: EstimatePrice | null;
  reserveBasisPoints?: number;
  reserveRoundWhole?: boolean;
  amountMinor: string | null;
  issue: 'unknownQuantity' | 'unknownPrice' | null;
}
export interface EstimateSubtotal { currency: string; vat: EstimatePrice['vat']; knownAmountMinor: string }
export interface ProjectEstimateDto {
  name: string;
  complete: boolean;
  excludedMaterials: string[];
  lines: EstimateLine[];
  subtotals: EstimateSubtotal[];
  assumptions: string[];
}

export interface EstimateDifferenceLine {
  key: string;
  kind: EstimateKind;
  change: 'added' | 'removed' | 'modified';
  before: EstimateLine | null;
  after: EstimateLine | null;
}
export interface EstimateDifferenceSubtotal {
  currency: string;
  vat: EstimatePrice['vat'];
  beforeMinor: string | null;
  afterMinor: string | null;
  knownDeltaMinor: string | null;
}
export interface EstimateDifference {
  lines: EstimateDifferenceLine[];
  subtotals: EstimateDifferenceSubtotal[];
  totalsComparable: boolean;
}
export interface EstimateComparisonDto {
  before: ProjectEstimateDto;
  after: ProjectEstimateDto;
  difference: EstimateDifference;
}
