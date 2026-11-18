import { z } from 'zod';
import { numericId } from './devices';

export const revisionIdSchema = z.string().uuid().transform(value => value.toLowerCase());
export const revisionVersionIdsSchema = z.array(numericId).max(1000).refine(ids => new Set(ids).size === ids.length, 'Версии файлов не должны повторяться');
export const createRevisionSchema = z.object({
  requestKey: revisionIdSchema,
  name: z.string().trim().min(1, 'Укажите название выпуска').max(255),
  comment: z.string().max(10000),
  // Omitted selects each document's latest version. An empty list selects none.
  versionIds: revisionVersionIdsSchema.optional(),
}).strict();
export const revisionListSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().nonnegative().safe().default(0),
}).strict();
export type CreateRevisionInput = z.input<typeof createRevisionSchema>;
export type RevisionListInput = z.infer<typeof revisionListSchema>;
export interface RevisionSummaryDto {
  id: string;
  projectId: number;
  number: number;
  name: string;
  comment: string;
  author: { id: number; name: string };
  createdAt: string;
  snapshotSha256: string;
  fileCount: number;
}
export interface RevisionFileDto {
  id: number;
  documentId: number;
  documentName: string;
  versionNumber: number;
  filename: string;
  fileSize: number;
  sha256: string;
}
export interface RevisionDetailDto extends RevisionSummaryDto { files: RevisionFileDto[] }

export type RevisionValue = string | number | boolean | null | readonly RevisionValue[] | { readonly [key: string]: RevisionValue };
export type RevisionFieldChange = { field: string; before?: RevisionValue; after?: RevisionValue };
export interface RevisionDeviceChange {
  deviceId: number;
  beforeDeviceId?: number;
  afterDeviceId?: number;
  kind: 'added' | 'removed' | 'renamed' | 'modified';
  beforeDesignation: string | null;
  afterDesignation: string | null;
  fields: RevisionFieldChange[];
}
export interface RevisionComparisonDto {
  beforeId: string; afterId: string; devices: RevisionDeviceChange[];
  match?: 'copyOrigin';
}
export interface RelatedRevisionProject { id: number; name: string; code: string }
