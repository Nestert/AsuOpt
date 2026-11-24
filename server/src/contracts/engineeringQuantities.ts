import { z } from 'zod';
import { numericId } from './devices';

const engineeringUnits = {
  m: { quantity: 'length', si: 'm', factor: 1, offset: 0 },
  mm: { quantity: 'length', si: 'm', factor: 0.001, offset: 0 },
  Pa: { quantity: 'pressure', si: 'Pa', factor: 1, offset: 0 },
  kPa: { quantity: 'pressure', si: 'Pa', factor: 1000, offset: 0 },
  MPa: { quantity: 'pressure', si: 'Pa', factor: 1000000, offset: 0 },
  bar: { quantity: 'pressure', si: 'Pa', factor: 100000, offset: 0 },
  mbar: { quantity: 'pressure', si: 'Pa', factor: 100, offset: 0 },
  'm³/s': { quantity: 'volumeFlow', si: 'm³/s', factor: 1, offset: 0 },
  'm³/h': { quantity: 'volumeFlow', si: 'm³/s', factor: 1 / 3600, offset: 0 },
  'kg/m³': { quantity: 'massPerVolume', si: 'kg/m³', factor: 1, offset: 0 },
  'mg/m³': { quantity: 'massPerVolume', si: 'kg/m³', factor: 0.000001, offset: 0 },
  K: { quantity: 'temperature', si: 'K', factor: 1, offset: 0 },
  '°C': { quantity: 'temperature', si: 'K', factor: 1, offset: 273.15 },
  A: { quantity: 'current', si: 'A', factor: 1, offset: 0 },
  mA: { quantity: 'current', si: 'A', factor: 0.001, offset: 0 },
  '%': { quantity: 'fraction', si: '1', factor: 0.01, offset: 0 },
} as const;
export type EngineeringUnit = keyof typeof engineeringUnits;
export const supportedEngineeringUnits = Object.keys(engineeringUnits) as EngineeringUnit[];
const aliases = new Map<string, EngineeringUnit>([
  ['м', 'm'], ['мм', 'mm'], ['Па', 'Pa'], ['кПа', 'kPa'], ['МПа', 'MPa'], ['бар', 'bar'], ['мбар', 'mbar'],
  ['m3/s', 'm³/s'], ['м³/с', 'm³/s'], ['м3/с', 'm³/s'],
  ['m3/h', 'm³/h'], ['м³/ч', 'm³/h'], ['м3/ч', 'm³/h'],
  ['kg/m3', 'kg/m³'], ['кг/м³', 'kg/m³'], ['кг/м3', 'kg/m³'],
  ['mg/m3', 'mg/m³'], ['мг/м³', 'mg/m³'], ['мг/м3', 'mg/m³'],
  ['°С', '°C'], ['А', 'A'], ['мА', 'mA'],
]);

export type EngineeringRangeSource = { rangeText: string | null; unitText: string | null; numericMin: number | null; numericMax: number | null };
export type EngineeringRangeValue = {
  min: number; max: number; unit: EngineeringUnit;
  quantity: typeof engineeringUnits[EngineeringUnit]['quantity']; siUnit: typeof engineeringUnits[EngineeringUnit]['si'];
  siMin: number; siMax: number;
};
type Failure = 'missing_range' | 'ambiguous_range' | 'incomplete_range' | 'source_conflict' | 'invalid_range' | 'unknown_unit';
export type EngineeringRangePreview = { status: 'candidate'; source: EngineeringRangeSource; value: EngineeringRangeValue } | { status: Failure; source: EngineeringRangeSource };

const numeric = '([+-]?\\d+(?:[.,]\\d+)?)';
const rangeExpression = new RegExp(`^${numeric}\\s*(?:[-–—…]|\\.{2,3})\\s*${numeric}$`);

function explicitUnit(value: string): value is EngineeringUnit {
  return Object.prototype.hasOwnProperty.call(engineeringUnits, value);
}

export const engineeringUnitSchema = z.custom<EngineeringUnit>(value => typeof value === 'string' && explicitUnit(value), 'Выберите известную единицу');

export function normalizedEngineeringRange(min: number, max: number, unit: EngineeringUnit): EngineeringRangeValue | undefined {
  const { quantity, si, factor, offset } = engineeringUnits[unit];
  const siMin = min * factor + offset, siMax = max * factor + offset;
  if (min > max || !Number.isFinite(siMin) || !Number.isFinite(siMax) || (quantity === 'temperature' && siMin < 0)) return undefined;
  return { min, max, unit, quantity, siUnit: si, siMin, siMax };
}

export function previewEngineeringRange(input: Pick<EngineeringRangeSource, 'rangeText' | 'unitText'> & Partial<EngineeringRangeSource>): EngineeringRangePreview {
  const source = { rangeText: input.rangeText, unitText: input.unitText,
    numericMin: input.numericMin ?? null, numericMax: input.numericMax ?? null };
  const text = source.rangeText?.trim().replace(/−/g, '-') ?? '';
  const match = rangeExpression.exec(text);
  const parsed = match ? [Number(match[1].replace(',', '.')), Number(match[2].replace(',', '.'))] as const : undefined;
  const { numericMin, numericMax } = source;
  const hasNumeric = numericMin !== null || numericMax !== null;
  if (hasNumeric && (numericMin === null || numericMax === null)) return { status: 'incomplete_range', source };
  if (!hasNumeric && !parsed) return { status: text ? 'ambiguous_range' : 'missing_range', source };
  if (numericMin !== null && parsed && (numericMin !== parsed[0] || numericMax !== parsed[1])) return { status: 'source_conflict', source };
  const min = numericMin ?? parsed![0], max = numericMax ?? parsed![1];
  if (!Number.isFinite(min) || !Number.isFinite(max) || min > max) return { status: 'invalid_range', source };

  const symbol = source.unitText?.trim().normalize('NFC') ?? '';
  const unit = explicitUnit(symbol) ? symbol : aliases.get(symbol);
  if (!unit) return { status: 'unknown_unit', source };
  const value = normalizedEngineeringRange(min, max, unit);
  return value ? { status: 'candidate', source, value } : { status: 'invalid_range', source };
}

export const engineeringRangeSubjectSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('kip'), id: numericId }).strict(),
  z.object({ kind: z.literal('signal'), id: z.uuid().transform(id => id.toLowerCase()) }).strict(),
]);
