import { apiClient } from '../../services/api';
import type { Page } from '../../../../server/src/contracts/devices';
import type { WiringExportPreview,WiringExportInput,WiringDeletePreview,WiringDeleteApply,CableCreate,CablePatch,CableCoreCreate,CableCorePatch,TerminalStripCreate,TerminalStripPatch,WiringPointCreate,WiringPointPatch,WireConnectionCreate,WireConnectionPatch,WiringCircuitCreate,WiringCircuitPatch } from '../../../../server/src/contracts/wiring';
import type { CableDto,CableCoreDto,TerminalStripDto,WiringPointDto,WireConnectionDto,WiringCircuitDto,WiringCircuitGraph,WiringInstanceGraph,WiringHistoryInput,WiringHistoryPage,WiringIssuesInput,WiringIssuesPage,WiringEntityKind } from '../../../../server/src/contracts/wiring';
export type WireRows={cable:CableDto;core:CableCoreDto;strip:TerminalStripDto;point:WiringPointDto;connection:WireConnectionDto;circuit:WiringCircuitDto};
export type WireRow=WireRows[WiringEntityKind];
export const resources={cable:'cables',core:'cores',strip:'strips',point:'points',connection:'connections',circuit:'circuits'} as const;
const path=(project:number)=>`/v2/projects/${project}/wiring`;
export const wiringApi={
 exportPreview:async(project:number,body:WiringExportInput,signal?:AbortSignal)=>(await apiClient.post<WiringExportPreview>(path(project)+'/export/preview',body,{signal})).data,
 download:async(project:number,body:WiringExportInput,signal?:AbortSignal)=>{try{const response=await apiClient.post<Blob>(path(project)+'/export',body,{responseType:'blob',signal});const disposition=String(response.headers['content-disposition']??'');return{blob:response.data,filename:/filename="([A-Za-z0-9_.-]+)"/.exec(disposition)?.[1]??`wiring-${project}.xlsx`};}catch(error){const response=(error as {response?:{data:unknown}}).response;if(response?.data instanceof Blob){try{response.data=JSON.parse(await response.data.text());}catch{}}throw error;}},
 removePreview:async(project:number,kind:WiringEntityKind,id:string,body:{expectedUpdatedAt:string},signal?:AbortSignal)=>(await apiClient.post<WiringDeletePreview>(path(project)+'/'+resources[kind]+'/'+id+'/remove/preview',body,{signal})).data,
 remove:async(project:number,kind:WiringEntityKind,id:string,body:WiringDeleteApply)=>(await apiClient.post<{removedId:string;affected:WiringDeletePreview['affected']}>(path(project)+'/'+resources[kind]+'/'+id+'/remove/apply',body)).data,
 createCable:async(project:number,body:CableCreate)=>(await apiClient.post<CableDto>(path(project)+'/cables',body)).data,
 updateCable:async(project:number,id:string,body:CablePatch)=>(await apiClient.put<CableDto>(path(project)+'/cables/'+id,body)).data,
 createCore:async(project:number,cableId:string,body:CableCoreCreate)=>(await apiClient.post<CableCoreDto>(path(project)+'/cables/'+cableId+'/cores',body)).data,
 updateCore:async(project:number,id:string,body:CableCorePatch)=>(await apiClient.put<CableCoreDto>(path(project)+'/cores/'+id,body)).data,
 createStrip:async(project:number,body:TerminalStripCreate)=>(await apiClient.post<TerminalStripDto>(path(project)+'/strips',body)).data,
 updateStrip:async(project:number,id:string,body:TerminalStripPatch)=>(await apiClient.put<TerminalStripDto>(path(project)+'/strips/'+id,body)).data,
 createPoint:async(project:number,body:WiringPointCreate)=>(await apiClient.post<WiringPointDto>(path(project)+'/points',body)).data,
 updatePoint:async(project:number,id:string,body:WiringPointPatch)=>(await apiClient.put<WiringPointDto>(path(project)+'/points/'+id,body)).data,
 createConnection:async(project:number,body:WireConnectionCreate)=>(await apiClient.post<WireConnectionDto>(path(project)+'/connections',body)).data,
 updateConnection:async(project:number,id:string,body:WireConnectionPatch)=>(await apiClient.put<WireConnectionDto>(path(project)+'/connections/'+id,body)).data,
 createCircuit:async(project:number,body:WiringCircuitCreate)=>(await apiClient.post<WiringCircuitDto>(path(project)+'/circuits',body)).data,
 updateCircuit:async(project:number,id:string,body:WiringCircuitPatch)=>(await apiClient.put<WiringCircuitDto>(path(project)+'/circuits/'+id,body)).data,
 list:async<K extends WiringEntityKind>(project:number,kind:K,params:unknown,signal?:AbortSignal,cableId?:string)=>(await apiClient.get<Page<WireRows[K]>>(path(project)+'/'+(kind==='core'?`cables/${cableId}/cores`:resources[kind]),{params,signal})).data,
 get:async<K extends WiringEntityKind>(project:number,kind:K,id:string,signal?:AbortSignal)=>(await apiClient.get<WireRows[K]>(path(project)+'/'+resources[kind]+'/'+id,{signal})).data,
 circuit:async(project:number,id:string,signal?:AbortSignal)=>(await apiClient.get<WiringCircuitGraph>(path(project)+'/circuits/'+id+'/graph',{signal})).data,
 instance:async(project:number,id:string,signal?:AbortSignal)=>(await apiClient.get<WiringInstanceGraph>(path(project)+'/instances/'+id+'/graph',{signal})).data,
 history:async(project:number,params:WiringHistoryInput,signal?:AbortSignal)=>(await apiClient.get<WiringHistoryPage>(path(project)+'/history',{params,signal})).data,
 issues:async(project:number,params:WiringIssuesInput,signal?:AbortSignal)=>(await apiClient.get<WiringIssuesPage>(path(project)+'/issues',{params,signal})).data,
};
export const wireLabel=(row:WireRow)=>'coreLabel' in row?row.kind==='core'?`${row.cableLabel} / ${row.coreLabel}`:row.label??'Перемычка без метки':row.label;
export const wireHref=(project:number,kind:WiringEntityKind|'instance',id:string,url:URLSearchParams)=>`/projects/${project}/wiring/${kind}/${id}`+(url.size?'?'+url.toString():'');
