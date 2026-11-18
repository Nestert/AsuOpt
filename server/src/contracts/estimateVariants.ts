import { z } from 'zod';
import type { Page } from './devices';
import { projectEstimateSchema, type EstimatePrice } from './projectEstimate';

export const estimateVariantIdSchema = z.string().uuid().transform(value => value.toLowerCase());
const version = z.number().int().positive().safe();
const receipt = { requestKey: estimateVariantIdSchema };
export const createEstimateVariantSchema = z.object({ ...receipt, content: projectEstimateSchema }).strict();
export const updateEstimateVariantSchema = z.object({ ...receipt, expectedVersion: version, content: projectEstimateSchema }).strict();
export const estimateVariantListSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().nonnegative().safe().default(0),
}).strict();
export const previewEstimatePricesSchema = z.object({ csv: z.string().min(1).max(512 * 1024) }).strict();
export const applyEstimatePricesSchema = previewEstimatePricesSchema.extend({
  ...receipt, previewToken: z.string().regex(/^[a-f0-9]{64}$/),
});

export interface EstimateVariantSummary {
  id: string;
  projectId: number;
  name: string;
  version: number;
  createdBy: number;
  updatedBy: number;
  createdAt: string;
  updatedAt: string;
}
export interface EstimateVariantDto extends EstimateVariantSummary { content: z.output<typeof projectEstimateSchema> }
export type EstimateVariantPage = Page<EstimateVariantSummary>;
export interface EstimatePriceImportRow {
  row: number;
  key: string;
  name: string | null;
  execution: string | null;
  before: EstimatePrice | null;
  price: EstimatePrice | null;
  issue: { code: 'INVALID_ROW' | 'UNKNOWN_KEY' | 'DUPLICATE_KEY' | 'EXCLUDED_KEY'; message: string } | null;
}
export interface EstimatePricePreview {
  variantId: string;
  version: number;
  valid: boolean;
  previewToken: string | null;
  items: EstimatePriceImportRow[];
}
