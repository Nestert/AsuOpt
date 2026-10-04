import { z } from 'zod';
import type { JobState } from './jobs';
import { importPageSchema, type ImportPreviewInput, type ImportSessionDto } from './imports';

export const importHistoryQuerySchema = importPageSchema.extend({
  q: z.string().trim().max(255).default(''),
  author: z.string().trim().max(255).default(''),
  from: z.iso.datetime().optional(), to: z.iso.datetime().optional(),
}).strict().refine(input => !input.from || !input.to || input.from <= input.to, 'Начало периода позже конца');
export const importProfileSaveSchema = z.object({
  name: z.string().trim().min(1).max(120), sessionId: z.string().uuid(),
  expectedUpdatedAt: z.string().optional(),
}).strict();
export const importSourceRetireSchema = z.object({confirmation:z.literal('УДАЛИТЬ ИСХОДНИК')}).strict();
export type ImportHistoryQuery = z.infer<typeof importHistoryQuerySchema>;
export type ImportProfileSave = z.infer<typeof importProfileSaveSchema>;
export interface ImportProfile {
  id:number; projectId:number; name:string; format:'csv'|'xlsx'; config:ImportPreviewInput;
  columns:Array<{field:string;index:number;header:string}>;
  createdBy:string|null; createdAt:string; updatedAt:string;
}
export interface ImportHistoryItem extends ImportSessionDto {
  author:string|null; authorId:number; sourceAvailable:boolean; sourceBytes:number; retiredAt:string|null;
  hasPreview:boolean; status:'draft'|JobState;
  error:string|null;
}
export interface ImportMissingPosition {deviceId:number;designation:string;deviceType:string}
export interface ImportReconciliation {
  added:number;changed:number;unchanged:number;errors:number;category:ImportPreviewInput['category'];
  items:ImportMissingPosition[];total:number;limit:number;offset:number;
}
export interface ImportRetention {
  source:'explicit'; reports:'until_project_deleted';
  description:string;
}
export interface ImportPage<T> {items:T[];total:number;limit:number;offset:number}
