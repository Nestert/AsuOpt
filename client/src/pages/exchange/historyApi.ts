import { apiClient } from '../../services/api';
import type { ImportHistoryItem, ImportHistoryQuery, ImportPage, ImportProfile, ImportProfileSave, ImportReconciliation, ImportRetention } from '../../../../server/src/contracts/importHistory';
import type { ImportPreviewInput } from '../../../../server/src/contracts/imports';
const prefix=(project:number)=>`/v2/projects/${project}/imports`;
export const importHistoryApi={
  list:async(project:number,input:ImportHistoryQuery,signal?:AbortSignal)=>(await apiClient.get<ImportPage<ImportHistoryItem>>(prefix(project),{params:input,signal})).data,
  retention:async(project:number,signal?:AbortSignal)=>(await apiClient.get<ImportRetention>(`${prefix(project)}/retention`,{signal})).data,
  profiles:async(project:number,q:string,signal?:AbortSignal)=>(await apiClient.get<ImportPage<ImportProfile>>(`${prefix(project)}/profiles`,{params:{q,limit:100,offset:0},signal})).data,
  save:async(project:number,input:ImportProfileSave,id?:number)=>(id?(await apiClient.put<ImportProfile>(`${prefix(project)}/profiles/${id}`,input)):(await apiClient.post<ImportProfile>(`${prefix(project)}/profiles`,input))).data,
  resolve:async(project:number,id:number,sessionId:string)=>(await apiClient.post<ImportPreviewInput>(`${prefix(project)}/profiles/${id}/resolve`,{sessionId})).data,
  retire:async(project:number,id:string)=>(await apiClient.post<{retiredAt:string}>(`${prefix(project)}/${id}/retire`,{confirmation:'УДАЛИТЬ ИСХОДНИК'})).data,
  reconciliation:async(project:number,id:string,offset:number,signal?:AbortSignal)=>(await apiClient.get<ImportReconciliation>(`${prefix(project)}/${id}/reconciliation`,{params:{limit:25,offset},signal})).data,
  xlsx:async(project:number,id:string,jobId:string,signal?:AbortSignal)=>{
    try{return(await apiClient.get<Blob>(`${prefix(project)}/${id}/jobs/${jobId}/report.xlsx`,{responseType:'blob',signal})).data;}
    catch(error){const response=(error as {response?:{data:unknown}}).response;if(response?.data instanceof Blob){try{response.data=JSON.parse(await response.data.text());}catch{}}throw error;}
  },
};
