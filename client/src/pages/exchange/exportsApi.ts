import { apiClient } from '../../services/api';
import type { ExportPreview, ProjectExportInput } from '../../../../server/src/contracts/exports';
const path=(projectId:number)=>`/v2/projects/${projectId}/exports`;
export const exportsApi={
  preview:async(projectId:number,input:ProjectExportInput,signal?:AbortSignal)=>(await apiClient.post<ExportPreview>(`${path(projectId)}/preview`,input,{signal})).data,
  download:async(projectId:number,input:ProjectExportInput,signal?:AbortSignal,onProgress?:(_received:number,_total?:number)=>void)=>{
    try {
      const response=await apiClient.post<Blob>(path(projectId),input,{responseType:'blob',signal,onDownloadProgress:event=>onProgress?.(event.loaded,event.total)});
      const disposition=String(response.headers['content-disposition']??'');
      const filename=/filename="([A-Za-z0-9_.-]+)"/.exec(disposition)?.[1]??`${input.kind}-${projectId}.${input.format}`;
      return{blob:response.data,filename};
    }catch(error){const response=(error as {response?:{data:unknown}}).response;if(response?.data instanceof Blob){try{response.data=JSON.parse(await response.data.text());}catch{}}throw error;}
  },
};
