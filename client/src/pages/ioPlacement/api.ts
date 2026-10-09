import { apiClient } from '../../services/api';
import type { Page } from '../../../../server/src/contracts/devices';
import type { CabinetDto,ControllerDto,StationDto,ModuleDto,DefinitionDto,DefinitionVersionDto,SlotDto,ChannelDto,ChannelAssignmentDto,IoSummary,IoAuditDto,IoListInput,ChannelListInput,CabinetCreate,CabinetPatch,ControllerCreate,ControllerPatch,ControllerReserveInput,StationCreate,StationPatch,SlotCreate,SlotPatch,PlacementDelete,ModuleDefinition,ModuleDefinitionPublish,ModuleInstallInput,ModuleInstallApply,ModuleInstallPreview,ChannelAssignmentInput,ChannelAssignmentApply,ChannelAssignmentPreview,ChannelUnassign,ChannelUnassignPreview,ChannelPin,IoExportInput,IoExportPreview } from '../../../../server/src/contracts/ioPlacement';
import type { IoProposalInput, IoProposalApply, IoProposalPreview, IoProposalResult } from '../../../../server/src/contracts/ioProposal';
const path=(project:number)=>`/v2/projects/${project}/io`;
const resource={cabinet:'cabinets',controller:'controllers',station:'stations',module:'modules',definition:'module-definitions'} as const;
type EntityMap={cabinet:CabinetDto;controller:ControllerDto;station:StationDto;module:ModuleDto;definition:DefinitionDto};
export const ioPlacementApi={
  list:async<K extends keyof EntityMap>(project:number,kind:K,params:IoListInput&{cabinetId?:string;controllerId?:string;stationId?:string},signal?:AbortSignal)=>(await apiClient.get<Page<EntityMap[K]>>(path(project)+'/'+resource[kind],{params,signal})).data,
  get:async<K extends keyof EntityMap>(project:number,kind:K,id:string,signal?:AbortSignal)=>(await apiClient.get<EntityMap[K]>(path(project)+'/'+resource[kind]+'/'+id,{signal})).data,
  createCabinet:async(project:number,body:CabinetCreate)=>(await apiClient.post<CabinetDto>(path(project)+'/cabinets',body)).data,
  updateCabinet:async(project:number,id:string,body:CabinetPatch)=>(await apiClient.put<CabinetDto>(path(project)+'/cabinets/'+id,body)).data,
  createController:async(project:number,body:ControllerCreate)=>(await apiClient.post<ControllerDto>(path(project)+'/controllers',body)).data,
  updateController:async(project:number,id:string,body:ControllerPatch)=>(await apiClient.put<ControllerDto>(path(project)+'/controllers/'+id,body)).data,
  reserve:async(project:number,id:string,body:ControllerReserveInput)=>(await apiClient.put<ControllerDto>(path(project)+'/controllers/'+id+'/reserve',body)).data,
  createStation:async(project:number,body:StationCreate)=>(await apiClient.post<StationDto>(path(project)+'/stations',body)).data,
  updateStation:async(project:number,id:string,body:StationPatch)=>(await apiClient.put<StationDto>(path(project)+'/stations/'+id,body)).data,
  slots:async(project:number,id:string,signal?:AbortSignal)=>(await apiClient.get<Page<SlotDto>>(path(project)+'/stations/'+id+'/slots',{signal})).data,
  createSlot:async(project:number,stationId:string,body:SlotCreate)=>(await apiClient.post<SlotDto>(path(project)+'/stations/'+stationId+'/slots',body)).data,
  updateSlot:async(project:number,id:string,body:SlotPatch)=>(await apiClient.put<SlotDto>(path(project)+'/slots/'+id,body)).data,
  removeSlot:async(project:number,id:string,body:PlacementDelete)=>(await apiClient.post<{removedId:string}>(path(project)+'/slots/'+id+'/remove',body)).data,
  remove:async(project:number,kind:Exclude<keyof EntityMap,'definition'>,id:string,body:PlacementDelete)=>(await apiClient.post<{removedId:string}>(path(project)+'/'+resource[kind]+'/'+id+'/remove',body)).data,
  createDefinition:async(project:number,content:ModuleDefinition)=>(await apiClient.post<{definition:DefinitionDto;version:DefinitionVersionDto}>(path(project)+'/module-definitions',{content})).data,
  versions:async(project:number,id:string,params:IoListInput,signal?:AbortSignal)=>(await apiClient.get<Page<DefinitionVersionDto>>(path(project)+'/module-definitions/'+id+'/versions',{params,signal})).data,
  version:async(project:number,id:string,signal?:AbortSignal)=>(await apiClient.get<DefinitionVersionDto>(path(project)+'/module-versions/'+id,{signal})).data,
  publishDefinition:async(project:number,id:string,body:ModuleDefinitionPublish)=>(await apiClient.post<{definition:DefinitionDto;version:DefinitionVersionDto}>(path(project)+'/module-definitions/'+id+'/versions',body)).data,
  archiveDefinition:async(project:number,id:string,body:{expectedUpdatedAt:string;archived:boolean})=>(await apiClient.put<DefinitionDto>(path(project)+'/module-definitions/'+id+'/archive',body)).data,
  installPreview:async(project:number,body:ModuleInstallInput)=>(await apiClient.post<ModuleInstallPreview>(path(project)+'/modules/install/preview',body)).data,
  install:async(project:number,body:ModuleInstallApply)=>(await apiClient.post<ModuleDto>(path(project)+'/modules/install/apply',body)).data,
  updateModule:async(project:number,id:string,body:{expectedUpdatedAt:string;changes:{name:string}})=>(await apiClient.put<ModuleDto>(path(project)+'/modules/'+id,body)).data,
  channels:async(project:number,params:ChannelListInput,signal?:AbortSignal)=>(await apiClient.get<Page<ChannelDto>>(path(project)+'/channels',{params,signal})).data,
  channel:async(project:number,id:string,signal?:AbortSignal)=>(await apiClient.get<ChannelDto>(path(project)+'/channels/'+id,{signal})).data,
  forInstance:async(project:number,id:string,signal?:AbortSignal)=>(await apiClient.get<ChannelAssignmentDto|null>(path(project)+'/instances/'+id+'/assignment',{signal})).data,
  assignmentPreview:async(project:number,body:ChannelAssignmentInput)=>(await apiClient.post<ChannelAssignmentPreview>(path(project)+'/assignments/preview',body)).data,
  assign:async(project:number,body:ChannelAssignmentApply)=>(await apiClient.post<ChannelAssignmentDto>(path(project)+'/assignments/apply',body)).data,
  unassignPreview:async(project:number,id:string,body:{expectedUpdatedAt:string})=>(await apiClient.post<ChannelUnassignPreview>(path(project)+'/assignments/'+id+'/unassign/preview',body)).data,
  unassign:async(project:number,id:string,body:ChannelUnassign)=>(await apiClient.post<{removedId:string;instanceId:string;channelId:string}>(path(project)+'/assignments/'+id+'/unassign',body)).data,
  pin:async(project:number,id:string,body:ChannelPin)=>(await apiClient.put<ChannelAssignmentDto>(path(project)+'/assignments/'+id+'/pin',body)).data,
  summary:async(project:number,signal?:AbortSignal)=>(await apiClient.get<IoSummary>(path(project)+'/summary',{signal})).data,
  audit:async(project:number,params:IoListInput&{entityKind?:string;entityId?:string},signal?:AbortSignal)=>(await apiClient.get<Page<IoAuditDto>>(path(project)+'/audit',{params,signal})).data,
  download:async(project:number,body:IoExportInput,signal?:AbortSignal)=>{try{const response=await apiClient.post<Blob>(path(project)+'/export',body,{responseType:'blob',signal});const disposition=String(response.headers['content-disposition']??'');return{blob:response.data,filename:/filename="([A-Za-z0-9_.-]+)"/.exec(disposition)?.[1]??`io-${project}.xlsx`};}catch(error){const response=(error as {response?:{data:unknown}}).response;if(response?.data instanceof Blob){try{response.data=JSON.parse(await response.data.text());}catch{}}throw error;}},
  proposalPreview:async(project:number,body:IoProposalInput,signal?:AbortSignal)=>(await apiClient.post<IoProposalPreview>(path(project)+'/proposals/preview',body,{signal})).data,
  proposalApply:async(project:number,body:IoProposalApply)=>(await apiClient.post<IoProposalResult>(path(project)+'/proposals/apply',body)).data,
  exportPreview:async(project:number,body:IoExportInput,signal?:AbortSignal)=>(await apiClient.post<IoExportPreview>(path(project)+'/export/preview',body,{signal})).data,
};
