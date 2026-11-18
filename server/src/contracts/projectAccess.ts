import { z } from 'zod';

export const projectRoleSchema = z.enum(['owner', 'editor', 'reader']);
export type ProjectRole = z.infer<typeof projectRoleSchema>;
export const projectMemberPageSchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0),
}).strict();
export const projectMemberRoleSchema = z.object({ role: projectRoleSchema }).strict();
export const projectMemberInviteSchema = projectMemberRoleSchema.extend({ username: z.string().trim().min(1).max(100) });

export interface ProjectMember {
  userId: number;
  username: string;
  role: ProjectRole;
  isActive: boolean;
}
