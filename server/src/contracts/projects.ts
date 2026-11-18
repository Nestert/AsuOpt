import type { ProjectRole } from './projectAccess';
import { z } from 'zod';
import { numericId } from './devices';
export const copyProjectSchema = z.object({
  name: z.string().trim().min(1).max(255),
  code: z.string().trim().min(1).max(50).transform((value) => value.toUpperCase()),
  description: z.string().max(5000).nullable().optional(),
}).strict();
export type CopyProjectInput = z.infer<typeof copyProjectSchema>;
export interface CopiedProject {
  id: number; name: string; code: string; description: string | null; status: 'active';
  settings: string | null; createdBy: number; createdAt: string; updatedAt: string; deviceCount: number;
}
export interface CopyProjectResult { projectId: number; operationId: string; devices: number; documents: number; versions: number; project: CopiedProject }
export const projectStatusSchema = z.enum(['active', 'archived', 'template']);
const projectSettingsSchema = z.record(z.string(), z.json()).nullable();
export const createProjectSchema = copyProjectSchema.extend({ settings: projectSettingsSchema.optional() });
export const updateProjectSchema = copyProjectSchema.partial().extend({
  expectedUpdatedAt: z.string().nullable(), status: projectStatusSchema.optional(), settings: projectSettingsSchema.optional(),
}).refine((input) => Object.keys(input).some((key) => key !== 'expectedUpdatedAt'), { message: 'Укажите изменения проекта' });
export const projectListSchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(50), offset: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0),
  q: z.string().trim().max(255).optional(), status: projectStatusSchema.optional(),
  sort: z.enum(['name','code','status','createdAt','updatedAt']).default('updatedAt'),
  order: z.enum(['ASC','DESC']).default('DESC'),
}).strict();
export const projectParamsSchema = z.object({ projectId: numericId });
export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;
export type ProjectListInput = z.infer<typeof projectListSchema>;
export interface ProjectDTO {
  id: number; name: string; code: string; description: string | null; status: 'active' | 'archived' | 'template';
  settings: string | null; createdBy: number | null; createdAt: string | null; updatedAt: string | null;
  deviceCount: number; documentCount: number; role?: ProjectRole;
}
