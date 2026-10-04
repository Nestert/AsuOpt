import { z } from 'zod';
import { numericId, signalDefinitionShape, type Page, type SignalCounts } from './devices';

export const signalNatures=['unclassified','physical','logical','network']as const;
export const signalNatureSchema=z.enum(signalNatures);
export const signalReviewSchema=z.enum(['unchecked','checked']);
const text=(maximum:number)=>z.string().trim().max(maximum).nullable().transform(value=>value===''?null:value);
const fields={name:text(255),purpose:text(10000),nature:signalNatureSchema,electricalInterface:text(255),measureUnit:text(255),rangeText:text(1000),rangeMin:z.number().finite().nullable(),rangeMax:z.number().finite().nullable(),plc:text(255)};
const range=(data:{rangeMin?:number|null;rangeMax?:number|null},context:z.RefinementCtx)=>{if(data.rangeMin!==null&&data.rangeMin!==undefined&&data.rangeMax!==null&&data.rangeMax!==undefined&&data.rangeMin>data.rangeMax)context.addIssue({code:'custom',path:['rangeMax'],message:'Верхняя граница меньше нижней'});};
export const signalInstanceMetadataSchema=z.object({...fields,name:fields.name.default(null),purpose:fields.purpose.default(null),nature:fields.nature.default('unclassified'),electricalInterface:fields.electricalInterface.default(null),measureUnit:fields.measureUnit.default(null),rangeText:fields.rangeText.default(null),rangeMin:fields.rangeMin.default(null),rangeMax:fields.rangeMax.default(null),plc:fields.plc.default(null)}).strict().superRefine(range);
export const signalInstancePatchSchema=z.object({expectedUpdatedAt:z.string().min(1).max(40),changes:z.object(fields).partial().strict().refine(data=>Object.keys(data).length>0,'Нет изменений').superRefine(range)}).strict();
const requestKey=z.string().uuid().overwrite(value=>value.toLowerCase());
export const signalDetailPreviewSchema=z.object({deviceId:numericId,signalId:numericId,count:z.number().int().min(1).max(500),nature:signalNatureSchema.default('unclassified')}).strict();
export const signalDetailApplySchema=signalDetailPreviewSchema.extend({requestKey,previewToken:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
export const signalInstanceReviewSchema=z.object({expectedUpdatedAt:z.string().min(1).max(40),action:signalReviewSchema}).strict();
export const signalUndetailSchema=z.object({expectedUpdatedAt:z.string().min(1).max(40),requestKey,confirmation:z.literal('ВЕРНУТЬ В КОЛИЧЕСТВЕННЫЙ УЧЁТ')}).strict();
export const signalInstanceListSchema=z.object({q:z.string().trim().max(255).default(''),deviceId:numericId.optional(),signalId:numericId.optional(),ioType:signalDefinitionShape.type.optional(),nature:signalNatureSchema.optional(),review:signalReviewSchema.optional(),limit:z.coerce.number().int().min(1).max(100).default(25),offset:z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0)}).strict();
export type SignalNature=z.infer<typeof signalNatureSchema>;
export type SignalReview=z.infer<typeof signalReviewSchema>;
export type SignalInstanceMetadata=z.infer<typeof signalInstanceMetadataSchema>;
export type SignalInstancePatch=z.infer<typeof signalInstancePatchSchema>;
export type SignalDetailInput=z.infer<typeof signalDetailPreviewSchema>;
export type SignalDetailApplyInput=z.infer<typeof signalDetailApplySchema>;
export type SignalInstanceListInput=z.infer<typeof signalInstanceListSchema>;
export type SignalInstanceReviewInput=z.infer<typeof signalInstanceReviewSchema>;
export type SignalUndetailInput=z.infer<typeof signalUndetailSchema>;
export interface SignalDetailBalance {total:number;detailed:number;undetailed:number}
/** Instances describe the canonical count, and never add to it. */
export function signalDetailBalance(total:number,detailed:number):SignalDetailBalance{
  if(!Number.isSafeInteger(total)||total<0||total>1000000||!Number.isSafeInteger(detailed)||detailed<0||detailed>total)throw new RangeError('Детализация не соответствует каноническому количеству');
  return{total,detailed,undetailed:total-detailed};
}
export interface SignalInstanceDto extends SignalInstanceMetadata {
  id:string;projectId:number;deviceId:number;signalId:number;designation:string;definitionName:string;ioType:keyof SignalCounts;
  review:SignalReview;reviewedBy:number|null;reviewedAt:string|null;createdBy:number|null;createdAt:string;updatedAt:string;
}
export type SignalInstancePage=Page<SignalInstanceDto>;
export interface SignalDetailPreview {
  projectId:number;deviceId:number;signalId:number;designation:string;definitionName:string;ioType:keyof SignalCounts;
  balance:SignalDetailBalance;willDetail:number;remainingAfter:number;nature:SignalNature;manualAssignment:true;previewToken:string;
}
export interface SignalDetailResult {deviceId:number;signalId:number;created:number;balance:SignalDetailBalance;instanceIds:string[]}
export interface SignalInstanceSummary {counts:SignalCounts;detailed:SignalCounts;undetailed:SignalCounts;byNature:Record<SignalNature,SignalCounts>;checked:number;unchecked:number}
export const signalNatureLabels:Record<SignalNature,string>={unclassified:'Не определено',physical:'Физический I/O',logical:'Логический признак',network:'Сетевой обмен'};
export const signalReviewLabels:Record<SignalReview,string>={unchecked:'Не проверен',checked:'Проверен инженером'};
export const signalInstanceFieldLabels:Record<keyof SignalInstanceMetadata,string>={name:'Инженерное имя',purpose:'Назначение',nature:'Природа сигнала',electricalInterface:'Электрический интерфейс',measureUnit:'Единица',rangeText:'Исходный диапазон',rangeMin:'Нижняя граница',rangeMax:'Верхняя граница',plc:'ПЛК (текст)'};
