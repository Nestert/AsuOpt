import { z } from 'zod';
import { accountPreferencesSchema } from './accounts';
import { deviceFilterSchema, deviceTableSortSchema, engineeringFilterFields, validSystemFilter } from './deviceFilters';
import { projectMemberPageSchema } from './projectAccess';

const scope = z.enum(['personal', 'shared']);
const name = z.string().trim().normalize().min(1, 'Введите название представления').max(100);
const standardColumns = [
  'posDesignation', 'deviceType', 'description', 'systemCode', 'dataCategory', 'signalCounts',
  'equipmentCode', 'lineNumber', 'cabinetName', 'plcType', 'exVersion', 'parentSystem', 'updatedAt',
] as const;
const columns = z.enum([...standardColumns, ...engineeringFilterFields.filter(field => !field.startsWith('device.'))]);

export const savedDeviceConfigurationSchema = z.object({
  filter: deviceFilterSchema.refine(validSystemFilter, {
    path: ['systemCode'], message: 'Выберите систему или «Без системы»',
  }),
  sort: deviceTableSortSchema,
  order: z.enum(['ASC', 'DESC']),
  pageSize: accountPreferencesSchema.shape.devicePageSize,
  columns: z.array(columns).min(1).max(columns.options.length)
    .refine(values => values.includes('posDesignation') && new Set(values).size === values.length,
      'Добавьте «Обозначение» и укажите каждую колонку один раз'),
}).strict();

export const savedDeviceViewIdSchema = z.uuid();
export const savedDeviceViewPageSchema = projectMemberPageSchema.extend({ scope: scope.optional() });
export const createSavedDeviceViewSchema = z.object({
  requestKey: z.uuid(), name, scope, configuration: savedDeviceConfigurationSchema,
}).strict();
export const savedDeviceViewVersionSchema = z.object({ expectedVersion: z.coerce.number().int().positive().safe() }).strict();
export const renameSavedDeviceViewSchema = savedDeviceViewVersionSchema.extend({ name });

export type SavedDeviceConfiguration = z.infer<typeof savedDeviceConfigurationSchema>;
export type SavedDeviceViewScope = z.infer<typeof scope>;
export type SavedDeviceViewPage = z.infer<typeof savedDeviceViewPageSchema>;
export type CreateSavedDeviceView = z.infer<typeof createSavedDeviceViewSchema>;
export type RenameSavedDeviceView = z.infer<typeof renameSavedDeviceViewSchema>;
export interface SavedDeviceView {
  id: string;
  name: string;
  scope: SavedDeviceViewScope;
  configuration: SavedDeviceConfiguration;
  version: number;
  updatedAt: string;
  canManage: boolean;
}
