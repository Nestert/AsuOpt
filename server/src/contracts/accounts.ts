import { z } from 'zod';
import type { Page } from './devices';

export const userRoles = ['admin', 'user'] as const;
export type UserRole = typeof userRoles[number];
export const defaultAccountPreferences = { startSection: 'devices', devicePageSize: 50 } as const;
const expectedUpdatedAt = z.string().max(50).nullable();
export const accountPreferencesSchema = z.object({
  startSection: z.enum(['devices', 'overview', 'jobs']),
  devicePageSize: z.literal([50, 100, 200]),
}).strict();
export const updateAccountPreferencesSchema = accountPreferencesSchema.extend({ expectedUpdatedAt });
export const accountPageSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().nonnegative().safe().default(0),
}).strict();
export const adminUsersListSchema = accountPageSchema.extend({
  q: z.string().trim().max(100).default(''),
  role: z.enum(userRoles).optional(),
  status: z.enum(['active', 'inactive']).optional(),
});
export function passwordFitsBcrypt(value: string) {
  const bytes = new globalThis.TextEncoder().encode(value);
  return bytes.length <= 72 && new globalThis.TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes) === value;
}
const newPassword = z.string().max(72)
  .refine(value => [...value].length >= 12, 'Введите не менее 12 символов')
  .refine(passwordFitsBcrypt, 'Пароль должен помещаться в 72 байта UTF-8');
export const createAccountUserSchema = z.object({
  username: z.string().trim().min(3, 'Введите не менее 3 символов').max(50),
  email: z.string().trim().max(100).email('Укажите корректный email'),
  password: newPassword,
  role: z.enum(userRoles).default('user'),
}).strict();
export const updateAccountUserSchema = z.object({
  expectedUpdatedAt,
  role: z.enum(userRoles).optional(),
  isActive: z.boolean().optional(),
}).strict().refine(value => value.role !== undefined || value.isActive !== undefined, 'Укажите роль или доступ');
export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Введите текущий пароль').max(255),
  newPassword,
}).strict().refine(value => value.newPassword !== value.currentPassword, { path: ['newPassword'], message: 'Введите другой пароль' });
export const authSessionIdSchema = z.string().uuid();
export const revokeAccountSessionsSchema = z.object({ scope: z.enum(['others', 'all']) }).strict();

export type AccountPreferences = z.output<typeof accountPreferencesSchema>;
export type UpdateAccountPreferences = z.output<typeof updateAccountPreferencesSchema>;
export type AccountPage = z.output<typeof accountPageSchema>;
export type AdminUsersList = z.output<typeof adminUsersListSchema>;
export type CreateAccountUser = z.output<typeof createAccountUserSchema>;
export type UpdateAccountUser = z.output<typeof updateAccountUserSchema>;
export type ChangePassword = z.output<typeof changePasswordSchema>;
export type RevokeAccountSessions = z.output<typeof revokeAccountSessionsSchema>;

export interface AccountUserDto {
  id: number;
  username: string;
  email: string;
  role: UserRole;
  isActive: boolean;
  createdAt: string | null;
  updatedAt: string | null;
}
export interface AccountPreferencesDto extends AccountPreferences { updatedAt: string | null }
export interface AccountProfileDto { user: AccountUserDto; preferences: AccountPreferencesDto }
export interface AccountSessionDto { id: string; current: boolean; createdAt: string; expiresAt: string; userAgent: string }
export type AccountSessionsPage = Page<AccountSessionDto>;
