import { wiringConfirmationSchema, type WiringChannelImpactDto } from './wiring';
import { exportScopeSchema } from './exports';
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
export const stationCreateSchema=z.object({controllerId:uuid,cabinetId:uuid,name,model:name.nullable(),slots:z.array(z.object({label:z.string().trim().min(1).max(64),acceptedFamilies:z.array(name).max(50).refine(values=>new Set(values).size===values.length,'Семейства не должны повторяться').nullable()}).strict()).min(1).max(500).refine(slots=>new Set(slots.map(slot=>slot.label)).size===slots.length,'Метки слотов не должны повторяться')}).strict();
export const moduleInstallPreviewSchema=z.object({definitionVersionId:uuid,slotIds:z.array(uuid).min(1).max(16).refine(ids=>new Set(ids).size===ids.length,'Слоты не должны повторяться'),name}).strict();
export const channelAssignmentPreviewSchema=z.object({instanceId:uuid,channelId:uuid,modeKey:name,address:name.nullable(),pinned:z.boolean()}).strict();
export const channelAssignmentApplySchema=channelAssignmentPreviewSchema.extend({previewToken:z.string().regex(/^[a-f0-9]{64}$/),requestKey:uuid,wiringConfirmation:wiringConfirmationSchema.optional()}).strict();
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

export const moduleDefinitionCreateSchema=z.object({content:moduleDefinitionSchema}).strict();
export const moduleDefinitionPublishSchema=z.object({expectedLatestVersionId:uuid,content:moduleDefinitionSchema}).strict();
export const moduleDefinitionArchiveSchema=z.object({expectedUpdatedAt:version,archived:z.boolean()}).strict();
export const controllerPatchSchema=z.object({expectedUpdatedAt:version,changes:controllerCreateSchema.partial().refine(changes=>Object.keys(changes).length>0,'Нет изменений')}).strict();
export const stationPatchSchema=z.object({expectedUpdatedAt:version,changes:stationCreateSchema.omit({controllerId:true,slots:true}).partial().refine(changes=>Object.keys(changes).length>0,'Нет изменений')}).strict();
export const slotPatchSchema=z.object({expectedUpdatedAt:version,changes:z.object({label:z.string().trim().min(1).max(64),acceptedFamilies:z.array(name).max(50).refine(values=>new Set(values).size===values.length,'Семейства не должны повторяться').nullable()}).partial().strict().refine(changes=>Object.keys(changes).length>0,'Нет изменений')}).strict();
export const moduleInstallApplySchema=moduleInstallPreviewSchema.extend({previewToken:z.string().regex(/^[a-f0-9]{64}$/),requestKey:uuid}).strict();
export const modulePatchSchema=z.object({expectedUpdatedAt:version,changes:z.object({name}).strict()}).strict();
export const placementDeleteSchema=z.object({expectedUpdatedAt:version,confirmation:z.literal('УДАЛИТЬ'),requestKey:uuid}).strict();
export const channelUnassignPreviewSchema=z.object({expectedUpdatedAt:version}).strict();
export const channelUnassignSchema=channelUnassignPreviewSchema.extend({confirmation:z.literal('ОСВОБОДИТЬ КАНАЛ'),requestKey:uuid,previewToken:z.string().regex(/^[a-f0-9]{64}$/).optional(),wiringConfirmation:wiringConfirmationSchema.optional()}).strict();
export const channelPinSchema=z.object({expectedUpdatedAt:version,pinned:z.boolean()}).strict();
export const ioListSchema=z.object({q:z.string().trim().max(255).default(''),limit:z.coerce.number().int().min(1).max(100).default(25),offset:z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0)}).strict();
export const channelListSchema=ioListSchema.extend({cabinetId:uuid.optional(),controllerId:uuid.optional(),stationId:uuid.optional(),moduleId:uuid.optional(),ioType:z.enum(['AI','AO','DI','DO']).optional(),state:z.enum(['all','free','occupied','unknown']).default('all')}).strict();
export type CabinetCreate=z.infer<typeof cabinetCreateSchema>;
export type CabinetPatch=z.infer<typeof cabinetPatchSchema>;
export type ControllerCreate=z.infer<typeof controllerCreateSchema>;
export type ControllerPatch=z.infer<typeof controllerPatchSchema>;
export type StationCreate=z.infer<typeof stationCreateSchema>;
export type StationPatch=z.infer<typeof stationPatchSchema>;
export type SlotPatch=z.infer<typeof slotPatchSchema>;
export type ModuleInstallInput=z.infer<typeof moduleInstallPreviewSchema>;
export type ModuleInstallApply=z.infer<typeof moduleInstallApplySchema>;
export type ModuleDefinitionPublish=z.infer<typeof moduleDefinitionPublishSchema>;
export type IoListInput=z.infer<typeof ioListSchema>;
export type ChannelListInput=z.infer<typeof channelListSchema>;
export type ChannelAssignmentApply=z.infer<typeof channelAssignmentApplySchema>;
export type ChannelUnassign=z.infer<typeof channelUnassignSchema>;
export type ChannelPin=z.infer<typeof channelPinSchema>;
export type PlacementDelete=z.infer<typeof placementDeleteSchema>;
export type ControllerReserveInput=z.infer<typeof controllerReserveSchema>;
export type IoEntityKind='cabinet'|'controller'|'station'|'module';
export interface PlacementEntity {id:string;projectId:number;name:string;createdBy:number;createdAt:string;updatedAt:string}
export interface CabinetDto extends PlacementEntity {location:string|null;description:string|null;controllers:number;stations:number}
export interface ControllerDto extends PlacementEntity {cabinetId:string;model:string|null;description:string|null;requiredReserve:import('./devices').SignalCounts|null;stations:number}
export interface StationDto extends PlacementEntity {controllerId:string;cabinetId:string;model:string|null;slots:number;modules:number}
export interface SlotDto {id:string;projectId:number;stationId:string;label:string;ordinal:number;acceptedFamilies:string[]|null;moduleId:string|null;updatedAt:string}
export interface DefinitionVersionDto {id:string;projectId:number;definitionId:string;version:number;content:ModuleDefinition;createdBy:number;createdAt:string}
export interface DefinitionDto extends PlacementEntity {archived:boolean;latestVersionId:string;versionCount:number;installations:number}
export interface ModuleDto extends PlacementEntity {stationId:string;definitionVersionId:string;configuration:ModuleDefinition;slotIds:string[];slotLabels:string[];channels:number;occupiedChannels:number}
export interface PlacementPath {cabinetId:string;cabinet:string;controllerId:string;controller:string;stationId:string;station:string;moduleId:string;module:string;slotLabels:string[]}
export interface ChannelAssignmentDto {path:PlacementPath;channelLabel:string;id:string;projectId:number;instanceId:string;channelId:string;modeKey:string;controllerId:string;address:string|null;pinned:boolean;createdBy:number;createdAt:string;updatedAt:string;engineeringName:string|null;designation:string;ioType:import('./signalInstances').SignalInstanceDto['ioType']}
export interface ChannelDto {id:string;projectId:number;label:string;ordinal:number;path:PlacementPath;modes:ChannelMode[];assignment:ChannelAssignmentDto|null;unknownInterfaces:boolean}
export interface ModuleInstallPreview {projectId:number;stationId:string;definitionVersionId:string;configuration:ModuleDefinition;slotIds:string[];slotLabels:string[];name:string;channels:number;previewToken:string}
export interface ChannelAssignmentPreview {wiringImpact:WiringChannelImpactDto|null;projectId:number;instance:SignalInstanceDto;channel:ChannelDto;mode:ChannelMode;compatibility:ChannelCompatibility;previous:ChannelAssignmentDto|null;occupiedBy:ChannelAssignmentDto|null;addressConflict:ChannelAssignmentDto|null;allowed:boolean;previewToken:string}
export interface IoAuditDto {id:string;projectId:number;entityKind:string;entityId:string;action:string;actorId:number;createdAt:string;before:unknown;after:unknown;operationId:string|null}
export interface IoSummary {canonicalCounts:import('./devices').SignalCounts;detailedCounts:import('./devices').SignalCounts;undetailedCounts:import('./devices').SignalCounts;physicalCounts:import('./devices').SignalCounts;logicalCounts:import('./devices').SignalCounts;networkCounts:import('./devices').SignalCounts;unclassifiedCounts:import('./devices').SignalCounts;unassignedPhysical:import('./devices').SignalCounts;controllers:Array<ControllerCapacity>}
export interface ControllerCapacity {controllerId:string;name:string;channels:number;occupied:number;free:number;unknownInterfaces:number;freeByType:import('./devices').SignalCounts;sharedFree:number;freeSlots:number;requiredReserve:import('./devices').SignalCounts|null;reserve:{configured:boolean;canMeetAll:boolean|null;assignedReserve:import('./devices').SignalCounts|null};assumptions:string[]}

export const slotCreateSchema=z.object({label:z.string().trim().min(1).max(64),ordinal:z.number().int().min(0).max(1000000),acceptedFamilies:z.array(name).max(50).refine(values=>new Set(values).size===values.length,'Семейства не должны повторяться').nullable()}).strict();
export type SlotCreate=z.infer<typeof slotCreateSchema>;

export const ioExportSchema=z.object({scope:exportScopeSchema}).strict();
export type IoExportInput=z.infer<typeof ioExportSchema>;
export interface IoExportPreview {project:{id:number;name:string;code:string};scope:import('./exports').ExportScope;devices:number;connections:number;unassignedPhysical:number;undetailed:number;hardwareScope:'project'|'connected';}

export interface ChannelUnassignPreview { assignment:ChannelAssignmentDto;wiringImpact:WiringChannelImpactDto|null;previewToken:string }
