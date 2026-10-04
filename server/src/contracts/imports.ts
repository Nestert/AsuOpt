import { z } from 'zod';
import type { JobState } from './jobs';
import { deviceShape, kipShape, zraShape, deviceLabels, kipLabels, zraLabels } from './devices';

export const importFields = [
  ...Object.keys(deviceShape).filter(field => !['dataCategory','parentDeviceReferenceId'].includes(field)).map(field => `device.${field}`),
  ...Object.keys(kipShape).map(field => `kip.${field}`),
  ...Object.keys(zraShape).map(field => `zra.${field}`),
];
export const importFieldLabels:Record<string,string>=Object.fromEntries([
  ...Object.entries(deviceLabels).map(([field,label])=>[`device.${field}`,label]),
  ...Object.entries(kipLabels).map(([field,label])=>[`kip.${field}`,`КИП · ${label}`]),
  ...Object.entries(zraLabels).map(([field,label])=>[`zra.${field}`,`ЗРА · ${label}`]),
  ['_row','Строка'],['mapping','Сопоставление колонок'],['parse','Настройки чтения'],['parse.sheet','Лист XLSX'],['parse.headerRow','Строка заголовков'],['parse.delimiter','Разделитель CSV'],['parse.encoding','Кодировка CSV'],['defaultDeviceType','Тип по умолчанию'],['clearEmpty','Очистка пустыми ячейками'],
]);
export const importParseSchema = z.object({
  sheet: z.string().max(255).optional(),
  delimiter: z.enum([',',';','\t','|']).default(';'),
  encoding: z.enum(['utf-8','windows-1251','utf-16le']).default('utf-8'),
  headerRow: z.number().int().min(1).max(10000).default(1),
}).strict();
export const importPreviewSchema = z.object({
  parse: importParseSchema,
  category: z.enum(['kip','zra','unknown']),
  mapping: z.record(z.string(),z.number().int().min(0).max(199)).refine(value => Object.keys(value).every(field => importFields.includes(field)), 'Неизвестное поле сопоставления')
    .refine(value => value['device.posDesignation'] !== undefined,'Сопоставьте позиционное обозначение'),
  defaultDeviceType: z.string().trim().min(1).max(255).optional(),
  clearEmpty: z.boolean().default(false),
  reconcile: z.boolean().optional(),
}).strict();
export const importApplySchema = z.object({
  previewToken:z.string().regex(/^[a-f0-9]{64}$/),
  requestKey:z.string().uuid().transform(value=>value.toLowerCase()),
  excludeErrorRows:z.boolean().default(false),
}).strict();
export const importPageSchema = z.object({limit:z.coerce.number().int().min(1).max(100).default(25),offset:z.coerce.number().int().min(0).max(10000).default(0)}).strict();
export type ImportParseInput=z.infer<typeof importParseSchema>;
export type ImportPreviewInput=z.infer<typeof importPreviewSchema>;
export type ImportApplyInput=z.infer<typeof importApplySchema>;
export interface ImportSourceRow {rowNumber:number;values:string[];errors:string[];numbers?:Record<number,number>}
export interface ImportTable {sheet:string|null;headers:string[];rows:ImportSourceRow[];warnings:string[]}
export interface ImportRowResult {
  rowNumber:number;designation:string;status:'create'|'update'|'skip'|'error';deviceId:number|null;
  changes:Array<{field:string;before:unknown;after:unknown}>;
  errors:Array<{field:string;message:string}>;reason:string|null;
}
export interface ImportCounts {total:number;create:number;update:number;skip:number;error:number}
export interface ImportSessionDto {id:string;projectId:number;filename:string;format:'csv'|'xlsx';sha256:string;createdAt:string;jobId:string|null;sourceAvailable?:boolean;retiredAt?:string|null}
export interface ImportAnalysis {session:ImportSessionDto;sheets:string[];table:Omit<ImportTable,'rows'>&{rows:ImportSourceRow[]};totalRows:number}
export interface ImportPreview {previewToken:string;counts:ImportCounts;items:ImportRowResult[];total:number;limit:number;offset:number;warnings:string[]}
export interface ImportSessionInfo {session:ImportSessionDto;config:ImportPreviewInput|null;previewToken:string|null}
export interface ImportAppliedRow extends ImportRowResult {applied:boolean}
export interface ImportResult {
  sessionId:string;filename:string;previewToken:string;counts:ImportCounts|null;appliedCounts:{created:number;updated:number};excludedErrorRows:boolean;
  rows:ImportAppliedRow[];finishedAt:string;rolledBack?:boolean;cancelled?:boolean;error?:string;totalRows:number;limit:number;offset:number;
}
export interface ImportReport {
  session:ImportSessionDto;job:{id:string;status:JobState;stage:string;completed:number;total:number;attempts:number;error:string|null};
  result:ImportResult|null;preview:ImportPreview|null;
}
