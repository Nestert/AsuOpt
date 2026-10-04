import { z } from 'zod';

export const jobStates = ['queued','running','cancel_requested','completed','failed','cancelled'] as const;
export const jobStateSchema = z.enum(jobStates);
export const jobKindSchema = z.enum(['device_import','document_comparison']);
export const jobListSchema = z.object({
  q:z.string().trim().max(255).default(''),
  kind:jobKindSchema.optional(),
  state:z.enum([...jobStates,'active']).optional(),
  limit:z.coerce.number().int().min(1).max(100).default(25),
  offset:z.coerce.number().int().min(0).max(40000).default(0),
}).strict();
export const jobControlSchema = z.object({
  requestKey:z.string().uuid().overwrite(value=>value.toLowerCase()),
  expectedUpdatedAt:z.string().min(1).max(40),
}).strict();
export const jobNotificationListSchema = z.object({
  unreadOnly:z.enum(['true','false']).default('false'),
  limit:z.coerce.number().int().min(1).max(100).default(25),
  offset:z.coerce.number().int().min(0).max(40000).default(0),
}).strict();
export type JobState=z.infer<typeof jobStateSchema>;
export type ProjectJobKind=z.infer<typeof jobKindSchema>;
export type JobListInput=z.infer<typeof jobListSchema>;
export type JobControlInput=z.infer<typeof jobControlSchema>;
export type JobNotificationListInput=z.infer<typeof jobNotificationListSchema>;
export type JobResultTarget =
  | {kind:'device_import';sessionId:string;jobId:string}
  | {kind:'document_comparison';documentId:number;comparisonId:number};
export interface ProjectJobDto {
  id:string;projectId:number;kind:ProjectJobKind;status:JobState;title:string;
  stage:string;completed:number;total:number;attempts:number;
  createdBy:number|null;author:string|null;createdAt:string;updatedAt:string;
  parentJobId:string|null;error:string|null;target:JobResultTarget|null;
  result:unknown|null;
}
export interface JobNotificationDto {
  id:number;projectId:number;jobId:string;title:string;status:JobState;
  createdAt:string;readAt:string|null;target:JobResultTarget|null;
}
export interface JobPage<T> {items:T[];total:number;limit:number;offset:number}
export interface JobNotificationPage extends JobPage<JobNotificationDto> {unread:number}
export const jobStateLabels:Record<JobState,string>={queued:'В очереди',running:'Выполняется',cancel_requested:'Отмена запрошена',completed:'Завершено',failed:'Ошибка',cancelled:'Отменено'};
export const jobStageLabels:Record<string,string>={queued:'В очереди',starting:'Запуск',recovered:'Восстановление',validating:'Проверка набора',applying:'Применение одной транзакцией',extracting_base:'Извлечение исходного PDF',extracting_target:'Извлечение новой версии PDF',comparing:'Сравнение',completed:'Завершено',failed:'Ошибка',cancel_requested:'Ожидание отмены до фиксации',cancelled:'Отменено до фиксации'};
export const jobActive=(state:JobState)=>['queued','running','cancel_requested'].includes(state);

export function jobResultPath(projectId:number,target:JobResultTarget):string {
  return target.kind==='device_import'?`/projects/${projectId}/exchange/import/${target.sessionId}?stage=4&job=${target.jobId}`:`/projects/${projectId}/documents/${target.documentId}?comparison=${target.comparisonId}`;
}
