import { apiClient } from '../../services/api';
import type { Page } from '../../../../server/src/contracts/devices';
import type { PdfGraphicsLayer, PdfGraphicsQuery, PdfGraphicsResult, PdfTextSearchQuery, PdfTextSearchResult } from '../../../../server/src/contracts/pdfInspection';
import type { ComparisonDto, CreateDocumentInput, DocumentDto, DocumentListInput, DocumentUploadResult, DocumentVersionDto, DocumentVersionInput, ScheduledComparisonDto, UpdateDocumentInput } from '../../../../server/src/contracts/documents';
export type { ComparisonDto, DocumentDto, DocumentVersionDto } from '../../../../server/src/contracts/documents';
const path=(projectId:number,documentId?:number)=>`/v2/projects/${projectId}/documents${documentId===undefined?'':`/${documentId}`}`;
const fetchBlob=async(url:string,signal?:AbortSignal)=>{
  try {return (await apiClient.get<Blob>(url,{responseType:'blob',signal})).data;}
  catch(error){
    const response=(error as {response?:{data:unknown}}).response;
    if(response?.data instanceof Blob){try{response.data=JSON.parse(await response.data.text());}catch{}}
    throw error;
  }
};
const upload=async(projectId:number,documentId:number|undefined,input:CreateDocumentInput|DocumentVersionInput,file:File,signal?:AbortSignal,onProgress?:(_sent:number,_total:number|undefined)=>void)=>{
  const data=new FormData();
  for (const [key,value] of Object.entries(input)) {
    if (value!==undefined) data.set(key,value===null?'null':String(value));
  }
  // Optional description has an actual empty value in multipart, not the text "null".
  if ('description' in input && input.description===null) data.delete('description');
  data.set('file',file);
  return (await apiClient.post<DocumentUploadResult>(`${path(projectId,documentId)}${documentId===undefined?'':'/versions'}`,data,{headers:{'Content-Type':'multipart/form-data'},signal,onUploadProgress:event=>onProgress?.(event.loaded,event.total)})).data;
};
export const documentsApi={
  list:async(projectId:number,params:DocumentListInput,signal?:AbortSignal)=>(await apiClient.get<Page<DocumentDto>>(path(projectId),{params,signal})).data,
  detail:async(projectId:number,id:number,signal?:AbortSignal)=>(await apiClient.get<DocumentDto>(path(projectId,id),{signal})).data,
  versions:async(projectId:number,id:number,params:DocumentListInput,signal?:AbortSignal)=>(await apiClient.get<Page<DocumentVersionDto>>(`${path(projectId,id)}/versions`,{params,signal})).data,
  comparison:async(projectId:number,id:number,comparisonId:number,signal?:AbortSignal)=>(await apiClient.get<ComparisonDto>(`${path(projectId,id)}/comparisons/${comparisonId}`,{signal})).data,
  create:(projectId:number,input:CreateDocumentInput,file:File,signal?:AbortSignal,onProgress?:(_sent:number,_total:number|undefined)=>void)=>upload(projectId,undefined,input,file,signal,onProgress),
  addVersion:(projectId:number,id:number,input:DocumentVersionInput,file:File,signal?:AbortSignal,onProgress?:(_sent:number,_total:number|undefined)=>void)=>upload(projectId,id,input,file,signal,onProgress),
  update:async(projectId:number,id:number,input:UpdateDocumentInput,signal?:AbortSignal)=>(await apiClient.put<DocumentDto>(path(projectId,id),input,{signal})).data,
  remove:async(projectId:number,id:number,expectedUpdatedAt:string|null,signal?:AbortSignal)=>(await apiClient.delete<{cleanupPending:boolean}>(path(projectId,id),{data:{expectedUpdatedAt},signal})).data,
  download:(projectId:number,id:number,versionId:number,signal?:AbortSignal)=>fetchBlob(`${path(projectId,id)}/versions/${versionId}/download`,signal),
  downloadReport:(projectId:number,id:number,comparisonId:number,signal?:AbortSignal)=>fetchBlob(`${path(projectId,id)}/comparisons/${comparisonId}/download`,signal),
  searchPdf: async (projectId: number, documentId: number, versionId: number, params: Pick<PdfTextSearchQuery, 'q' | 'first'>, signal: AbortSignal) =>
    (await apiClient.get<PdfTextSearchResult>(`${path(projectId, documentId)}/versions/${versionId}/text-search`, { params, signal })).data,
  graphics: async (projectId: number, documentId: number, comparisonId: number, params: PdfGraphicsQuery, signal: AbortSignal) =>
    (await apiClient.get<PdfGraphicsResult>(`${path(projectId, documentId)}/comparisons/${comparisonId}/graphics`, { params, signal })).data,
  previewPage: (projectId: number, documentId: number, versionId: number, page: number, signal: AbortSignal) =>
    fetchBlob(`${path(projectId, documentId)}/versions/${versionId}/preview/${page}`, signal),
  graphicsImage: (projectId: number, documentId: number, comparisonId: number, page: number, layer: PdfGraphicsLayer, signal: AbortSignal) =>
    fetchBlob(`${path(projectId, documentId)}/comparisons/${comparisonId}/graphics/${page}?layer=${layer}`, signal),
  compare:async(projectId:number,id:number,baseVersionId:number,targetVersionId:number,requestKey:string,signal?:AbortSignal)=>(await apiClient.post<ScheduledComparisonDto>(`${path(projectId,id)}/comparisons`,{baseVersionId,targetVersionId,requestKey},{signal})).data,
};
export function newRequestKey():string {
  const bytes=crypto.getRandomValues(new Uint8Array(16));bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
  const hex=[...bytes].map(value=>value.toString(16).padStart(2,'0')).join('');
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}
export function saveDownload(blob:Blob,name:string) {
  const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=name;
  document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
