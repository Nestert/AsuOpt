import { apiClient } from '../../services/api';
import type { ImportAnalysis, ImportApplyInput, ImportParseInput, ImportPreview, ImportPreviewInput, ImportReport, ImportSessionInfo } from '../../../../server/src/contracts/imports';
export type { ImportAnalysis, ImportPreview, ImportReport, ImportSessionInfo } from '../../../../server/src/contracts/imports';
const prefix=(project:number,id?:string)=>`/v2/projects/${project}/imports${id?`/${id}`:''}`;
export const importsApi={
  upload:async(project:number,file:File,parse:ImportParseInput,signal?:AbortSignal,progress?:(_loaded:number,_total?:number)=>void)=>{
    const body=new FormData();body.set('file',file);body.set('parse',JSON.stringify(parse));
    return(await apiClient.post<ImportAnalysis>(prefix(project),body,{headers:{'Content-Type':'multipart/form-data'},signal,onUploadProgress:event=>progress?.(event.loaded,event.total)})).data;
  },
  info:async(project:number,id:string,signal?:AbortSignal)=>(await apiClient.get<ImportSessionInfo>(prefix(project,id),{signal})).data,
  analyze:async(project:number,id:string,parse:ImportParseInput,signal?:AbortSignal)=>(await apiClient.post<ImportAnalysis>(`${prefix(project,id)}/analyze`,parse,{signal})).data,
  preview:async(project:number,id:string,config:ImportPreviewInput,signal?:AbortSignal)=>(await apiClient.post<ImportPreview>(`${prefix(project,id)}/preview`,config,{signal})).data,
  page:async(project:number,id:string,offset:number,signal?:AbortSignal)=>(await apiClient.get<ImportPreview>(`${prefix(project,id)}/preview`,{params:{limit:25,offset},signal})).data,
  apply:async(project:number,id:string,input:ImportApplyInput,signal?:AbortSignal)=>(await apiClient.post<{jobId:string;sessionId:string}>(`${prefix(project,id)}/apply`,input,{signal})).data,
  report:async(project:number,id:string,offset:number,signal?:AbortSignal,jobId?:string)=>(await apiClient.get<ImportReport>(`${prefix(project,id)}${jobId?`/jobs/${jobId}`:''}/report`,{params:{limit:25,offset},signal})).data,
  download:async(project:number,id:string,jobId:string,signal?:AbortSignal)=>{
    try{return(await apiClient.get<Blob>(`${prefix(project,id)}/jobs/${jobId}/report/download`,{responseType:'blob',signal})).data;}
    catch(error){const response=(error as {response?:{data:unknown}}).response;if(response?.data instanceof Blob){try{response.data=JSON.parse(await response.data.text());}catch{}}throw error;}
  },
};
