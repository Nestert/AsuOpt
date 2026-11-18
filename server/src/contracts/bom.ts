import { z } from 'zod';
import type { Page } from './devices';

export const bomKinds = ['device', 'cabinet', 'controller', 'station', 'module', 'strip', 'terminal', 'cable', 'jumper', 'fitting'] as const;
export type BomKind = typeof bomKinds[number];
export const bomKindLabels: Record<BomKind, string> = {
  device: 'Устройство', cabinet: 'Шкаф', controller: 'Контроллер', station: 'Станция', module: 'Модуль',
  strip: 'Клеммник', terminal: 'Клемма', cable: 'Кабель', jumper: 'Перемычка', fitting: 'Фитинги',
};
export const bomFilterSchema = z.object({ q: z.string().trim().max(255).default(''), kind: z.enum(bomKinds).optional() }).strict();
export const bomListSchema = bomFilterSchema.extend({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().nonnegative().safe().default(0),
});
export const bomMaterialLookupSchema = z.object({
  keys: z.array(z.string().regex(/^[a-f0-9]{64}$/)).min(1).max(60_000),
}).strict();
export type BomFilter = z.output<typeof bomFilterSchema>;
export type BomListInput = z.output<typeof bomListSchema>;
export type BomUnit = 'piece' | 'm';
export const bomUnitLabels: Record<BomUnit, string> = { piece: 'шт.', m: 'м' };

export interface BomSource {
  id: string;
  designation: string;
  quantity: number | null;
  quantityBasis: string | null;
}
export interface BomLine {
  key: string;
  kind: BomKind;
  name: string;
  manufacturer: string | null;
  article: string | null;
  model: string | null;
  execution: string | null;
  identified: boolean;
  unit: BomUnit;
  quantity: number | null;
  knownQuantity: number | null;
  incompleteSources: number;
  sources: BomSource[];
}
export type BomMaterialIdentity = Pick<BomLine, 'key' | 'name' | 'article' | 'execution'>;
export interface BomMaterialLookup { items: BomMaterialIdentity[] }
export interface BomProject { id: number; code: string; name: string }
export interface BomSnapshot { project: BomProject; items: BomLine[]; assumptions: string[] }
export type BomPage = Page<BomLine> & { project: BomProject; assumptions: string[] };
