import { z } from 'zod';

const page = z.number().int().positive().safe();
const incomingPage = z.coerce.number().pipe(page);
export const pdfTextSearchQuerySchema = z.object({
  q: z.string().trim().min(1, 'Введите текст для поиска').max(120),
  first: incomingPage.default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
}).strict();
export const pdfGraphicsQuerySchema = z.object({
  first: incomingPage.default(1),
  limit: z.coerce.number().int().min(1).max(8).default(4),
}).strict();
export const pdfGraphicsPageSchema = incomingPage;
export const pdfGraphicsLayerSchema = z.enum(['base', 'target', 'overlay']);
export const pdfGraphicsImageQuerySchema = z.object({ layer: pdfGraphicsLayerSchema.default('overlay') }).strict();

const unavailable = z.object({
  status: z.literal('unavailable'),
  reason: z.enum(['invalid_pdf', 'protected_pdf', 'empty_pdf']),
}).strict();
const range = { pageCount: page, firstPage: page, nextPage: page.nullable() };
export const pdfTextSearchResultSchema = z.union([unavailable, z.object({
  status: z.enum(['available', 'partial']), ...range,
  hits: z.array(z.object({ page, occurrences: page, snippet: z.string().max(300) })).max(100),
  unreadablePages: z.array(page).max(100),
}).strict()]);
const dimensions = z.object({ width: z.number().positive(), height: z.number().positive() });
const fraction = z.number().min(0).max(1);
const region = z.object({ x: fraction, y: fraction, width: fraction, height: fraction });
export const pdfGraphicsPageResultSchema = z.object({
  page,
  status: z.enum(['changed', 'unchanged', 'geometry', 'added', 'removed', 'unavailable']),
  baseSize: dimensions.nullable(),
  targetSize: dimensions.nullable(),
  changedPixels: z.number().int().nonnegative().optional(),
  comparedPixels: page.optional(),
  regions: z.array(region).max(40),
  regionCount: z.number().int().nonnegative(),
}).strict();
export const pdfGraphicsResultSchema = z.union([unavailable, z.object({
  status: z.literal('available'), ...range,
  pages: z.array(pdfGraphicsPageResultSchema).max(8),
}).strict()]);
export const pdfGraphicsImageSchema = z.union([unavailable,
  z.object({ status: z.enum(['page_missing', 'layer_unavailable', 'render_failed']) }).strict(),
  z.object({ status: z.literal('available'), png: z.base64().max(14 * 1024 * 1024) }).strict(),
]);

export type PdfTextSearchQuery = z.infer<typeof pdfTextSearchQuerySchema>;
export type PdfTextSearchResult = z.infer<typeof pdfTextSearchResultSchema>;
export type PdfGraphicsQuery = z.infer<typeof pdfGraphicsQuerySchema>;
export type PdfGraphicsResult = z.infer<typeof pdfGraphicsResultSchema>;
export type PdfGraphicsPageResult = z.infer<typeof pdfGraphicsPageResultSchema>;
export type PdfGraphicsLayer = z.infer<typeof pdfGraphicsLayerSchema>;
