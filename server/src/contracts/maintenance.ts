import { z } from 'zod';
import { numericId } from './devices';
export const maintenanceActions={project_devices:'Удалить устройства проекта',project_assignments:'Снять назначения проекта',project_wiring:'Удалить проводку проекта',project_delete:'Окончательно удалить проект',unused_signals:'Удалить неиспользуемые сигналы'};
export const maintenanceScopeSchema=z.discriminatedUnion('action',[
  z.object({action:z.literal('project_devices'),projectId:numericId}).strict(),
  z.object({action:z.literal('project_assignments'),projectId:numericId}).strict(),
  z.object({action:z.literal('project_wiring'),projectId:numericId}).strict(),
  z.object({action:z.literal('project_delete'),projectId:numericId}).strict(),
  z.object({action:z.literal('unused_signals')}).strict(),
]);
export const maintenanceApplySchema=z.object({scope:maintenanceScopeSchema,previewToken:z.string().regex(/^[a-f0-9]{64}$/),requestKey:z.string().uuid(),confirmation:z.string().max(50)}).strict();
export type MaintenanceScope=z.infer<typeof maintenanceScopeSchema>;
export type MaintenanceApply=z.infer<typeof maintenanceApplySchema>;
export interface MaintenancePreview {scope:MaintenanceScope;project:{id:number;name:string;code:string;status:string}|null;counts:Record<string,number>;confirmation:string;previewToken:string}
export interface MaintenanceResult {operationId:string;scope:MaintenanceScope;counts:Record<string,number>;cleanupPending:boolean}
export interface MaintenanceOverview {tables:Array<{name:string;count:number}>;integrity:string[];foreignKeyViolations:number;pendingFileDeletions:number;runningJobs:number;queuedJobs:number;failedJobs:number}
