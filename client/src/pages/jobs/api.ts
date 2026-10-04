import { apiClient } from '../../services/api';
import type { JobControlInput, JobListInput, JobNotificationListInput, JobNotificationPage, JobPage, ProjectJobDto } from '../../../../server/src/contracts/jobs';
const prefix=(project:number)=>`/v2/projects/${project}`;
export const jobsApi={
  list:async(project:number,input:JobListInput,signal?:AbortSignal)=>(await apiClient.get<JobPage<ProjectJobDto>>(`${prefix(project)}/jobs`,{params:input,signal})).data,
  get:async(project:number,id:string,signal?:AbortSignal)=>(await apiClient.get<ProjectJobDto>(`${prefix(project)}/jobs/${id}`,{signal})).data,
  control:async(project:number,id:string,action:'cancel'|'retry',input:JobControlInput)=>(await apiClient.post<ProjectJobDto>(`${prefix(project)}/jobs/${id}/${action}`,input)).data,
  notifications:async(project:number,input:JobNotificationListInput,signal?:AbortSignal)=>(await apiClient.get<JobNotificationPage>(`${prefix(project)}/job-notifications`,{params:input,signal})).data,
  read:async(project:number,id:number)=>(await apiClient.post<{readAt:string}>(`${prefix(project)}/job-notifications/${id}/read`,{})).data,
};
