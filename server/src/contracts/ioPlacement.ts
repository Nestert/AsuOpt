import { z } from 'zod';
import type { SignalInstanceDto } from './signalInstances';
const uuid=z.string().uuid().overwrite(value=>value.toLowerCase());
const name=z.string().trim().min(1).max(255);
const note=z.string().max(10000).nullable();
const version=z.string().min(1).max(40);
/** Catalog data is entered explicitly. An empty interface list is never a claim of compatibility. */
export const interfacePolicySchema=z.discriminatedUnion('kind',[
  z.object({kind:z.literal('unknown')}).strict(),
  z.object({kind:z.literal('unrestricted')}).strict(),
  z.object({kind:z.literal('one_of'),values:z.array(name).min(1).max(50).refine(values=>new Set(values).size===values.length,'Интерфейсы не должны повторяться')}).strict(),
]);
export const channelModeSchema=z.object({key:name,ioType:z.enum(['AI','AO','DI','DO']),interfaces:interfacePolicySchema}).strict();
export const moduleChannelSchema=z.object({label:z.string().trim().min(1).max(64),modes:z.array(channelModeSchema).min(1).max(16).refine(modes=>new Set(modes.map(mode=>mode.key)).size===modes.length,'Режимы не должны повторяться')}).strict();
export const moduleDefinitionSchema=z.object({name,manufacturer:name.nullable(),article:name.nullable(),family:name,occupiedSlots:z.number().int().min(1).max(16),channels:z.array(moduleChannelSchema).min(1).max(1024).refine(channels=>new Set(channels.map(channel=>channel.label)).size===channels.length,'Метки каналов не должны повторяться'),source:note}).strict();
export const cabinetCreateSchema=z.object({name,location:name.nullable(),description:note}).strict();
export const cabinetPatchSchema=z.object({expectedUpdatedAt:version,changes:cabinetCreateSchema.partial().refine(changes=>Object.keys(changes).length>0,'Нет изменений')}).strict();
export const controllerCreateSchema=z.object({cabinetId:uuid,name,model:name.nullable(),description:note}).strict();
export const stationCreateSchema=z.object({controllerId:uuid,cabinetId:uuid,name,model:name.nullable(),slots:z.array(z.object({label:z.string().trim().min(1).max(64),acceptedFamilies:z.array(name).max(50).nullable()}).strict()).min(1).max(500).refine(slots=>new Set(slots.map(slot=>slot.label)).size===slots.length,'Метки слотов не должны повторяться')}).strict();
export const moduleInstallPreviewSchema=z.object({definitionVersionId:uuid,slotIds:z.array(uuid).min(1).max(16).refine(ids=>new Set(ids).size===ids.length,'Слоты не должны повторяться'),name}).strict();
export const channelAssignmentPreviewSchema=z.object({instanceId:uuid,channelId:uuid,modeKey:name,address:name.nullable(),pinned:z.boolean()}).strict();
export const channelAssignmentApplySchema=channelAssignmentPreviewSchema.extend({previewToken:z.string().regex(/^[a-f0-9]{64}$/),requestKey:uuid}).strict();
export const controllerReserveSchema=z.object({expectedUpdatedAt:version,requiredReserve:z.object({AI:z.number().int().min(0).max(1000000),AO:z.number().int().min(0).max(1000000),DI:z.number().int().min(0).max(1000000),DO:z.number().int().min(0).max(1000000)}).strict().nullable()}).strict();
export type ChannelMode=z.infer<typeof channelModeSchema>;
export type ModuleDefinition=z.infer<typeof moduleDefinitionSchema>;
export type ChannelAssignmentInput=z.infer<typeof channelAssignmentPreviewSchema>;
export interface ChannelCompatibility {status:'compatible'|'incompatible'|'unknown';code:'OK'|'NOT_PHYSICAL'|'NATURE_UNKNOWN'|'TYPE_MISMATCH'|'INTERFACE_UNKNOWN'|'INTERFACE_MISSING'|'INTERFACE_MISMATCH';message:string}
/** Pure explanation for preview and future assignment guards; no entity, address or hardware data is inferred. */
export function channelCompatibility(instance:Pick<SignalInstanceDto,'ioType'|'nature'|'electricalInterface'>,mode:ChannelMode):ChannelCompatibility{
  if(instance.nature==='unclassified')return{status:'unknown',code:'NATURE_UNKNOWN',message:'Природа сигнала не определена'};
  if(instance.nature!=='physical')return{status:'incompatible',code:'NOT_PHYSICAL',message:'Логические признаки и сетевой обмен не занимают физический I/O'};
  if(instance.ioType!==mode.ioType)return{status:'incompatible',code:'TYPE_MISMATCH',message:'Тип I/O не соответствует режиму канала'};
  if(mode.interfaces.kind==='unknown')return{status:'unknown',code:'INTERFACE_UNKNOWN',message:'Допустимые электрические интерфейсы канала не заданы'};
  if(mode.interfaces.kind==='unrestricted')return{status:'compatible',code:'OK',message:'Совпадает тип I/O; интерфейс явно указан в каталоге как неограниченный'};
  if(!instance.electricalInterface?.trim())return{status:'unknown',code:'INTERFACE_MISSING',message:'Электрический интерфейс сигнала не задан'};
  if(!mode.interfaces.values.includes(instance.electricalInterface.trim()))return{status:'incompatible',code:'INTERFACE_MISMATCH',message:'Электрический интерфейс не входит в допустимые значения режима'};
  return{status:'compatible',code:'OK',message:'Совпадают тип I/O и явно заданный электрический интерфейс'};
}
