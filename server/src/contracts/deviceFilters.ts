import { z } from 'zod';
import { dataCategory, deviceLabels, kipLabels, zraLabels } from './devices';

export const engineeringFilterLabels = {
  'device.posDesignation': deviceLabels.posDesignation, 'device.description': deviceLabels.description,
  'device.cabinetName': deviceLabels.cabinetName, 'device.lineNumber': deviceLabels.lineNumber,
  'device.equipmentCode': deviceLabels.equipmentCode, 'device.plcType': deviceLabels.plcType,
  'device.parentSystem': deviceLabels.parentSystem, 'device.exVersion': deviceLabels.exVersion,
  'kip.unitArea': `КИП · ${kipLabels.unitArea}`, 'kip.manufacturer': kipLabels.manufacturer,
  'kip.article': kipLabels.article, 'kip.measureUnit': kipLabels.measureUnit,
  'kip.scale': kipLabels.scale, 'kip.connectionScheme': kipLabels.connectionScheme,
  'kip.plc': `КИП · ${kipLabels.plc}`, 'kip.responsibilityZone': kipLabels.responsibilityZone,
  'zra.unitArea': `ЗРА · ${zraLabels.unitArea}`, 'zra.nominalDiameter': zraLabels.nominalDiameter,
  'zra.pressureRating': zraLabels.pressureRating, 'zra.medium': zraLabels.medium,
  'zra.valveType': zraLabels.valveType, 'zra.actuatorType': zraLabels.actuatorType,
  'zra.emergencyPosition': zraLabels.emergencyPosition, 'zra.plc': `ЗРА · ${zraLabels.plc}`,
};
export const engineeringFilterFields = Object.keys(engineeringFilterLabels) as Array<keyof typeof engineeringFilterLabels>;
const field = z.enum(engineeringFilterFields as [keyof typeof engineeringFilterLabels, ...Array<keyof typeof engineeringFilterLabels>]);
const value = z.string().trim().min(1, 'Введите значение фильтра').max(255);
export const engineeringConditionSchema = z.discriminatedUnion('operator', [
  z.object({ field, operator: z.literal('equals'), value }).strict(),
  z.object({ field, operator: z.literal('contains'), value }).strict(),
  z.object({ field, operator: z.literal('empty') }).strict(),
]);
export const engineeringConditionsSchema = z.array(engineeringConditionSchema).max(20);
export type EngineeringCondition = z.infer<typeof engineeringConditionSchema>;
export const deviceFacetLabels = { cabinet: 'Шкафы', line: 'Линии', area: 'Участки', plc: 'ПЛК' };
export const deviceFacetFieldSchema = z.enum(['cabinet', 'line', 'area', 'plc']);
export const deviceFacetSchema = z.object({ field: deviceFacetFieldSchema, value: z.string().max(255).nullable() }).strict();
export type DeviceFacet = z.infer<typeof deviceFacetSchema>;
export interface DeviceFacetGroup extends DeviceFacet { count: number }
export const deviceFilterSchema = z.object({
  q: z.string().trim().max(255).optional(), deviceType: z.string().max(255).optional(),
  dataCategory: dataCategory.optional(), systemCode: z.string().max(255).optional(),
  noSystem: z.boolean().default(false), conditions: engineeringConditionsSchema.optional(),
  hasSignals: z.boolean().optional(), hasDocuments: z.boolean().optional(),
  facet: deviceFacetSchema.optional(),
}).strict();
export type DeviceFilter = z.infer<typeof deviceFilterSchema>;
export function validSystemFilter(value: { noSystem?: boolean; systemCode?: string }) {
  return !(value.noSystem && value.systemCode !== undefined);
}

// HTTP query values are encoded once as JSON; the same schema validates exports.
export const queryConditionsSchema = z.preprocess((input: unknown) => {
  if (typeof input !== 'string') return input;
  try { return JSON.parse(input) as unknown; } catch { return input; }
}, engineeringConditionsSchema.optional());
export const queryBooleanSchema = z.enum(['true', 'false']).transform(value => value === 'true').optional();
export const queryFacetSchema = z.preprocess((input: unknown) => {
  if (typeof input !== 'string') return input;
  try { return JSON.parse(input) as unknown; } catch { return input; }
}, deviceFacetSchema.optional());

export const deviceTableSortSchema = z.enum(['posDesignation', 'deviceType', 'description', 'systemCode', 'updatedAt']);
