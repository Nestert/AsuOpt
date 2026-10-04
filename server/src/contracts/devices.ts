// Browser-safe contracts. The Vite client will import this same module.
import { z } from 'zod';

export const numericId = z.union([z.number(), z.string().regex(/^\d+$/, 'Идентификатор должен содержать только цифры')])
  .transform((value) => Number(value)).pipe(z.number().int().positive().max(Number.MAX_SAFE_INTEGER));
export const dataCategory = z.enum(['kip', 'zra', 'unknown']);
const text = z.string().max(5000).nullable();
const shortText = z.string().max(255).nullable();
const nonnegativeInteger = z.number().int().min(0).max(1000000).nullable();

export const deviceShape = {
  posDesignation: z.string().trim().min(1).max(255),
  deviceType: z.string().trim().min(1).max(255),
  description: text, parentSystem: shortText, systemCode: shortText,
  plcType: shortText, exVersion: shortText, equipmentCode: shortText,
  lineNumber: shortText, cabinetName: shortText,
  parentDeviceReferenceId: numericId.nullable(),
  dataCategory,
};
export const kipShape = {
  section: shortText, unitArea: shortText, manufacturer: shortText, article: shortText,
  measureUnit: shortText, scale: shortText, note: text, docLink: text,
  responsibilityZone: shortText, connectionScheme: shortText, power: shortText,
  plc: shortText, exVersion: shortText, environmentCharacteristics: text,
  signalPurpose: text, controlPoints: nonnegativeInteger, completeness: text, measuringLimits: shortText,
};
export const zraShape = {
  unitArea: shortText, designType: shortText, valveType: shortText, actuatorType: shortText,
  pipePosition: shortText, nominalDiameter: shortText, pressureRating: shortText,
  pipeMaterial: shortText, medium: shortText, positionSensor: shortText, solenoidType: shortText,
  emergencyPosition: shortText, controlPanel: shortText, airConsumption: shortText,
  connectionSize: shortText, fittingsCount: nonnegativeInteger, tubeDiameter: shortText,
  limitSwitchType: shortText, positionerType: shortText, deviceDescription: text,
  category: shortText, plc: shortText, exVersion: shortText, operation: text, note: text,
};

export const devicePatchSchema = z.object(deviceShape).partial().strict();
export const kipPatchSchema = z.object(kipShape).partial().strict();
export const zraPatchSchema = z.object(zraShape).partial().strict();
export const createDeviceSchema = z.object({
  device: devicePatchSchema.extend({ posDesignation: deviceShape.posDesignation, deviceType: deviceShape.deviceType, dataCategory: dataCategory.default('unknown') }),
  kip: kipPatchSchema.optional(), zra: zraPatchSchema.optional(),
}).strict();
export const updateDeviceSchema = z.object({
  expectedUpdatedAt: z.string().nullable(), device: devicePatchSchema.default({}),
  kip: kipPatchSchema.optional(), zra: zraPatchSchema.optional(),
  clearPreviousParameters: z.boolean().default(false),
}).strict();
export const deleteDeviceSchema = z.object({ expectedUpdatedAt: z.string().nullable() }).strict();
export const assignSignalSchema = z.object({ count: z.number().int().min(0).max(1000000) }).strict();
export const selectedDeviceIds = z.array(numericId).min(1).max(500).refine((ids) => new Set(ids).size === ids.length, 'Устройства не должны повторяться');
export const autoAssignSchema = z.object({ deviceIds: selectedDeviceIds, signalCategory: z.string().trim().min(1).max(255) }).strict();

function operations<T extends Record<string, z.ZodType>>(shape: T) {
  const fields: Record<string, z.ZodType> = {};
  for (const [field, validator] of Object.entries(shape)) {
    fields[field] = z.discriminatedUnion('operation', [
      z.object({ operation: z.literal('keep') }).strict(),
      z.object({ operation: z.literal('set'), value: validator.refine((value) => value !== null, 'Для очистки выберите действие «Очистить»') }).strict(),
      z.object({ operation: z.literal('clear') }).strict(),
    ]).optional();
  }
  return z.object(fields).strict();
}
const batchDeviceShape = Object.fromEntries(Object.entries(deviceShape).filter(([field]) => !['posDesignation', 'dataCategory', 'parentDeviceReferenceId'].includes(field)));
export const batchChangesSchema = z.object({
  device: operations(batchDeviceShape).default({}),
  kip: operations(kipShape).default({}), zra: operations(zraShape).default({}),
}).strict();
export const batchPreviewSchema = z.object({ deviceIds: selectedDeviceIds, changes: batchChangesSchema }).strict();
export const batchApplySchema = batchPreviewSchema.extend({ previewToken: z.string().regex(/^[a-f0-9]{64}$/) });

export type CreateDeviceInput = z.infer<typeof createDeviceSchema>;
export type UpdateDeviceInput = z.infer<typeof updateDeviceSchema>;
export type BatchInput = z.infer<typeof batchPreviewSchema>;
export type AutoAssignInput = z.infer<typeof autoAssignSchema>;
export type DevicePatch = z.infer<typeof devicePatchSchema>;
export type SignalCounts = Record<'AI' | 'AO' | 'DI' | 'DO', number>;

export type DataCategory = z.infer<typeof dataCategory>;
export type KipPatch = z.infer<typeof kipPatchSchema>;
export type ZraPatch = z.infer<typeof zraPatchSchema>;
export interface DeviceDTO extends DevicePatch {
  id: number; projectId: number; posDesignation: string; deviceType: string;
  dataCategory: DataCategory; createdAt: string | null; updatedAt: string | null; signalCounts: SignalCounts;
  parameters?: { kip: KipPatch | null; zra: ZraPatch | null };
}
export interface DeviceAssignment { id: number; deviceId: number; signalId: number; name: string; type: string; count: number }
export interface DeviceDetail { device: DeviceDTO; kip: KipPatch | null; zra: ZraPatch | null; signals: DeviceAssignment[]; documentLinkCount?: number }
export interface Page<T> { items: T[]; total: number; limit: number; offset: number }
export interface DeviceGroup { systemCode: string | null; deviceType: string; count: number }
export interface SignalDefinition { id: number; name: string; type: string; category: string | null }
export interface BatchPreview {
  items: Array<{ before: { device: DeviceDTO; kip: KipPatch | null; zra: ZraPatch | null }; after: { device: DeviceDTO; kip: KipPatch | null; zra: ZraPatch | null }; changed: boolean }>;
  total: number; affected: number; previewToken: string;
}
export const deviceLabels: Record<keyof typeof deviceShape, string> = {
  posDesignation: 'Обозначение', deviceType: 'Тип устройства', description: 'Описание', parentSystem: 'Наименование системы', systemCode: 'Код системы', plcType: 'Тип ПЛК', exVersion: 'Взрывозащита', equipmentCode: 'Код оборудования', lineNumber: 'Номер линии', cabinetName: 'Шкаф', parentDeviceReferenceId: 'Родительское устройство', dataCategory: 'Категория данных',
};
export const kipLabels: Record<keyof typeof kipShape, string> = {
  section: 'Раздел', unitArea: 'Участок', manufacturer: 'Производитель', article: 'Артикул', measureUnit: 'Единица измерения', scale: 'Шкала', note: 'Примечание', docLink: 'Ссылка на документацию', responsibilityZone: 'Зона ответственности', connectionScheme: 'Схема подключения', power: 'Питание', plc: 'ПЛК', exVersion: 'Взрывозащита', environmentCharacteristics: 'Характеристики среды', signalPurpose: 'Назначение сигнала', controlPoints: 'Контрольные точки', completeness: 'Комплектность', measuringLimits: 'Пределы измерения',
};
export const zraLabels: Record<keyof typeof zraShape, string> = {
  unitArea: 'Участок', designType: 'Исполнение', valveType: 'Тип арматуры', actuatorType: 'Тип привода', pipePosition: 'Положение трубы', nominalDiameter: 'Диаметр DN', pressureRating: 'Давление PN', pipeMaterial: 'Материал трубы', medium: 'Среда', positionSensor: 'Датчик положения', solenoidType: 'Соленоид', emergencyPosition: 'Аварийное положение', controlPanel: 'Панель управления', airConsumption: 'Расход воздуха', connectionSize: 'Размер подключения', fittingsCount: 'Количество фитингов', tubeDiameter: 'Диаметр трубки', limitSwitchType: 'Концевые выключатели', positionerType: 'Позиционер', deviceDescription: 'Описание устройства', category: 'Категория арматуры', plc: 'ПЛК', exVersion: 'Взрывозащита', operation: 'Режим работы', note: 'Примечание',
};

export const signalDefinitionShape = {
  name: z.string().trim().min(1).max(255), type: z.enum(['AI', 'AO', 'DI', 'DO']),
  description: text, category: shortText, connectionType: shortText, voltage: shortText,
};
export const signalDefinitionCreateSchema = z.object(signalDefinitionShape).partial().extend({ name: signalDefinitionShape.name, type: signalDefinitionShape.type }).strict();
export const signalDefinitionPatchSchema = z.object(signalDefinitionShape).partial().strict().refine((value) => Object.keys(value).length > 0, 'Нет полей для обновления');
export type SignalDefinitionPatch = z.infer<typeof signalDefinitionPatchSchema>;
export const signalListOptionsSchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(100), offset: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0),
  sort: z.enum(['type', 'name', 'createdAt', 'updatedAt', 'totalCount']).default('type'),
  order: z.enum(['ASC', 'DESC', 'asc', 'desc']).default('ASC').transform((value) => value.toUpperCase() as 'ASC' | 'DESC'),
  q: z.string().trim().max(255).optional(), type: z.enum(['AI', 'AO', 'DI', 'DO']).optional(),
}).strict();
export interface SignalDefinitionDTO extends SignalDefinition { description: string | null; connectionType: string | null; voltage: string | null; totalCount: number }
