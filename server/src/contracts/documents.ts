import { z } from 'zod';
export const documentListSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0),
  q: z.string().trim().max(255).default(''),
}).strict();
const documentFields = {
  name: z.string().trim().min(1, 'Укажите название').max(255),
  description: z.string().max(10000).nullable().default(null),
};
const uploadRequestKey = z.string().uuid().transform(value => value.toLowerCase()).optional();
export const createDocumentSchema = z.object({ ...documentFields, changeComment: z.string().max(10000).default(''), requestKey: uploadRequestKey }).strict();
export const documentVersionSchema = z.object({
  changeComment: z.string().max(10000).default(''), requestKey: uploadRequestKey,
  expectedUpdatedAt: z.string().max(100).nullable(),
  compareWithPrevious: z.enum(['true', 'false']).default('true').transform(value => value === 'true'),
}).strict();
export const updateDocumentSchema = z.object({ ...documentFields, expectedUpdatedAt: z.string().max(100).nullable() }).strict();
export const deleteDocumentSchema = z.object({ expectedUpdatedAt: z.string().max(100).nullable() }).strict();
export type DocumentListInput = z.infer<typeof documentListSchema>;
export type CreateDocumentInput = z.infer<typeof createDocumentSchema>;
export type DocumentVersionInput = z.infer<typeof documentVersionSchema>;
export type UpdateDocumentInput = z.infer<typeof updateDocumentSchema>;
export interface DocumentVersionDto {
  id: number; documentId: number; versionNumber: number; filename: string; mimeType: string | null;
  fileSize: number | null; changeComment: string | null; uploadedBy: number | null; createdAt: string | null;
  comparisonId: number | null; comparisonStatus: string | null;
}
export interface DocumentDto {
  id: number; projectId: number; name: string; description: string | null; createdBy: number | null;
  createdAt: string | null; updatedAt: string | null; deviceLinkCount?: number; versionCount: number; latestVersion: DocumentVersionDto | null;
}
export interface ComparisonDto {
  id:number; documentId:number; baseVersionId:number; targetVersionId:number; status:string;
  reportJson:unknown; reportText:string|null; warnings:unknown; createdAt:string|null; startedAt:string|null; finishedAt:string|null;
  baseVersion:{id:number;versionNumber:number;filename:string}|null; targetVersion:{id:number;versionNumber:number;filename:string}|null;
  job:{id:string;status:string;stage:string;completed:number;total:number}|null;
}
export type ScheduledComparisonDto = Omit<ComparisonDto,'baseVersion'|'targetVersion'|'job'> & {jobId:string};
export interface DocumentUploadResult {document:DocumentDto;version:DocumentVersionDto;comparisonId:number|null;operationId:string}
export const pdfExtractSchema = z.object({
  available: z.boolean(), pageCount: z.number().int().min(0),
  pages: z.array(z.object({ page: z.number().int().positive(), text: z.string(), isScanned: z.boolean(), hasImages: z.boolean().optional(), error: z.string().nullable().optional() })),
  warnings: z.array(z.string()), error: z.string().nullable().optional(),
});
export type PdfExtract = z.infer<typeof pdfExtractSchema>;
export type ComparisonResultStatus = 'DONE' | 'PARTIAL' | 'UNAVAILABLE';
export const comparisonReportSchema = z.object({
  pageCount: z.number().int().min(0), comparedPages: z.number().int().min(0), partialPages: z.number().int().min(0), unavailablePages: z.number().int().min(0), changedPages: z.number().int().min(0),
  diffs: z.array(z.object({page:z.number().int().positive(),status:z.enum(['compared','added','removed','partial','unavailable']),changed:z.boolean().nullable(),baseText:z.string(),targetText:z.string(),added:z.array(z.string()),removed:z.array(z.string()),reordered:z.boolean()})),
});
export interface PageDiff {
  page: number; status: 'compared' | 'added' | 'removed' | 'partial' | 'unavailable'; changed: boolean | null;
  baseText: string; targetText: string; added: string[]; removed: string[]; reordered: boolean;
}
export interface ComparisonResult { status: ComparisonResultStatus; reportText: string; warnings: string[]; reportJson: { pageCount: number; comparedPages: number; partialPages: number; unavailablePages: number; changedPages: number; diffs: PageDiff[] } }
