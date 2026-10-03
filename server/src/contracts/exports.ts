import { z } from 'zod';
import { dataCategory, numericId } from './devices';

export const exportFilterSchema=z.object({
  q:z.string().trim().max(255).optional(),deviceType:z.string().max(255).optional(),dataCategory:dataCategory.optional(),systemCode:z.string().max(255).optional(),noSystem:z.boolean().default(false),
  sort:z.enum(['posDesignation','deviceType','description','systemCode','createdAt','updatedAt']).default('posDesignation'),order:z.enum(['ASC','DESC']).default('ASC'),
}).strict().refine(value=>!(value.noSystem&&value.systemCode!==undefined),'Выберите систему или «Без системы»');
export const exportScopeSchema=z.discriminatedUnion('mode',[
  z.object({mode:z.literal('all')}).strict(),
  z.object({mode:z.literal('filter'),filter:exportFilterSchema}).strict(),
  z.object({mode:z.literal('selected'),deviceIds:z.array(numericId).min(1).max(10000).refine(ids=>new Set(ids).size===ids.length,'Устройства не должны повторяться')}).strict(),
]);
export const signalExportLabels={device:'Обозначение',deviceType:'Тип устройства',systemCode:'Код системы',name:'Название сигнала',type:'Тип сигнала',count:'Количество',category:'Категория сигнала',connectionType:'Тип подключения',voltage:'Напряжение',description:'Описание сигнала',plc:'ПЛК'};
export const signalExportColumns=Object.keys(signalExportLabels) as Array<keyof typeof signalExportLabels>;
export const defaultSignalExportColumns=['device','deviceType','name','type','count','plc'] as const;
const columns=z.array(z.enum(signalExportColumns as [keyof typeof signalExportLabels,...Array<keyof typeof signalExportLabels>])).min(1).max(signalExportColumns.length).refine(value=>new Set(value).size===value.length,'Колонки не должны повторяться').default([...defaultSignalExportColumns]);
export const projectExportSchema=z.discriminatedUnion('kind',[
  z.object({kind:z.literal('devices'),format:z.literal('xlsx'),scope:exportScopeSchema}).strict(),
  z.object({kind:z.literal('signals'),format:z.enum(['xlsx','pdf']),scope:exportScopeSchema,columns}).strict(),
  z.object({kind:z.literal('questionnaire'),format:z.enum(['pdf','docx']),scope:exportScopeSchema}).strict(),
]);
export type ExportFilter=z.infer<typeof exportFilterSchema>;
export type ExportScope=z.infer<typeof exportScopeSchema>;
export type ProjectExportInput=z.infer<typeof projectExportSchema>;
export type SignalExportColumn=keyof typeof signalExportLabels;
export interface ExportPreview {project:{id:number;name:string;code:string};devices:number;assignments:number;signalCounts:Record<'AI'|'AO'|'DI'|'DO',number>;scope:ExportScope}
