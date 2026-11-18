import { z } from 'zod';
import { numericId } from './devices';

export const collaborationIdSchema = z.uuid().transform(id => id.toLowerCase());
const page = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().nonnegative().safe().default(0),
}).strict();
export const taskStatusSchema = z.enum(['open', 'in_progress', 'done']);
export const remarkStatusSchema = z.enum(['open', 'resolved']);
export const remarkTargetSchema = z.enum(['device', 'document']);

export const taskFieldsSchema = z.object({
  title: z.string().trim().min(1).max(255),
  details: z.string().trim().max(10000).nullable(),
  assigneeId: numericId,
  dueDate: z.iso.date(),
  status: taskStatusSchema,
}).strict();
export const createTaskSchema = taskFieldsSchema.extend({ requestKey: collaborationIdSchema });
export const updateTaskSchema = taskFieldsSchema.extend({ expectedUpdatedAt: z.iso.datetime() });
export const taskListSchema = page.extend({ status: taskStatusSchema.optional(), assigneeId: numericId.optional() });

export const createRemarkSchema = z.object({
  requestKey: collaborationIdSchema,
  targetKind: remarkTargetSchema,
  targetId: numericId,
  text: z.string().trim().min(1).max(10000),
}).strict();
export const updateRemarkSchema = z.object({ status: remarkStatusSchema, expectedUpdatedAt: z.iso.datetime() }).strict();
export const remarkListSchema = page.extend({
  status: remarkStatusSchema.optional(),
  targetKind: remarkTargetSchema.optional(),
  targetId: numericId.optional(),
}).refine(query => (query.targetKind === undefined) === (query.targetId === undefined), {
  path: ['targetId'], message: 'Укажите совместно тип и ID объекта',
});

export type CreateTask = z.infer<typeof createTaskSchema>;
export type UpdateTask = z.infer<typeof updateTaskSchema>;
export type ListTasks = z.infer<typeof taskListSchema>;
export type CreateRemark = z.infer<typeof createRemarkSchema>;
export type UpdateRemark = z.infer<typeof updateRemarkSchema>;
export type ListRemarks = z.infer<typeof remarkListSchema>;

type Person = { id: number; username: string };
type CollaborationEntry = {
  id: string;
  projectId: number;
  createdBy: Person;
  updatedBy: Person;
  createdAt: string;
  updatedAt: string;
};
export type ProjectTask = CollaborationEntry & Omit<z.infer<typeof taskFieldsSchema>, 'assigneeId'> & {
  assignee: Person & { canEdit: boolean };
  completedAt: string | null;
};
export type ProjectRemark = CollaborationEntry & Omit<CreateRemark, 'requestKey'> & {
  targetLabel: string;
  targetAvailable: boolean;
  status: z.infer<typeof remarkStatusSchema>;
  resolvedAt: string | null;
};
