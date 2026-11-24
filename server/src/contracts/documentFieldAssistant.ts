import { z } from 'zod';
import { numericId } from './devices';

const page = z.number().int().positive().safe();
const field = z.enum(['manufacturer', 'article']);
export const documentFieldAssistantQuery = z.object({
  versionId: numericId,
  first: z.coerce.number().pipe(page).optional(),
}).strict();
export type DocumentFieldAssistantQuery = z.infer<typeof documentFieldAssistantQuery>;

const evidence = z.object({ field, page, value: z.string().min(1).max(255), evidence: z.string().min(1).max(300) }).strict();
const scan = z.object({
  status: z.enum(['available', 'partial']), pageCount: page, firstPage: page, nextPage: page.nullable(),
  unreadablePages: z.array(page).max(25), candidates: z.array(evidence).max(50), truncated: z.boolean(),
}).strict();
const unavailable = z.object({
  status: z.literal('unavailable'), reason: z.enum(['invalid_pdf', 'protected_pdf', 'empty_pdf']),
}).strict();
const missing = z.object({ status: z.literal('page_missing') }).strict();
export const documentFieldInspectionSchema = z.union([scan, unavailable, missing]);
export type DocumentField = z.infer<typeof field>;
export type DocumentFieldEvidence = z.infer<typeof evidence>;
export interface DocumentFieldSuggestion {
  field: DocumentField;
  current: string | null;
  state: 'fill' | 'different' | 'match' | 'ambiguous';
  candidates: DocumentFieldEvidence[];
}
export interface DocumentFieldPreview {
  source: { documentId: number; name: string; filename: string; versionId: number; versionNumber: number; lockedPage: number | null };
  deviceUpdatedAt: string | null;
  inspection: z.infer<typeof unavailable> | z.infer<typeof missing> | Omit<z.infer<typeof scan>, 'candidates'>;
  suggestions: DocumentFieldSuggestion[];
}
