import { z } from 'zod';
import { applyEstimatePricesSchema, createEstimateVariantSchema, estimateVariantIdSchema, updateEstimateVariantSchema } from '../../../../server/src/contracts/estimateVariants';

const writeSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create'), body: createEstimateVariantSchema }).strict(),
  z.object({ action: z.literal('update'), id: estimateVariantIdSchema, body: updateEstimateVariantSchema }).strict(),
  z.object({ action: z.literal('prices'), id: estimateVariantIdSchema, body: applyEstimatePricesSchema }).strict(),
]);
export type EstimateWrite = z.output<typeof writeSchema>;
export const writeStorageKey = (project: number, user: number) => `asuopt:estimate-write:${user}:${project}`;

export function readEstimateWrite(key: string): EstimateWrite | undefined {
  try {
    const raw = sessionStorage.getItem(key);
    if (raw) {
      const parsed = writeSchema.safeParse(JSON.parse(raw));
      if (parsed.success) return parsed.data;
    }
  } catch { /* unavailable storage or an invalid former receipt */ }
}
