import { apiClient } from '../../services/api';
import type { Page, SignalDefinitionDTO } from '../../../../server/src/contracts/devices';
import type { CreateTemplateInput, DeviceTemplate, DeviceTemplateVersion, DeviceTemplateBinding, PublishTemplateVersionInput, TemplateInstance, TemplateCreatePreviewInput, TemplateCreateApplyInput, TemplateCreatePreview, TemplateUpdatePreviewInput, TemplateUpdateApplyInput, TemplateUpdatePreview, TemplateApplyResult } from '../../../../server/src/contracts/deviceTemplates';
import type { SignalRule, SignalRulePolicy, SignalRulePreview } from '../../../../server/src/contracts/signalRules';
const base=(projectId:number)=>'/v2/projects/'+projectId;
type Detail={template:DeviceTemplate;version:DeviceTemplateVersion};
export const typicalApi={
  templates:async(projectId:number,params:{q:string;limit:number;offset:number},signal?:AbortSignal)=>(await apiClient.get<Page<DeviceTemplate>>(base(projectId)+'/device-templates',{params,signal})).data,
  detail:async(projectId:number,id:number,signal?:AbortSignal)=>(await apiClient.get<Detail>(base(projectId)+'/device-templates/'+id,{signal})).data,
  version:async(projectId:number,id:number,signal?:AbortSignal)=>(await apiClient.get<DeviceTemplateVersion>(base(projectId)+'/device-template-versions/'+id,{signal})).data,
  versions:async(projectId:number,id:number,offset:number,signal?:AbortSignal)=>(await apiClient.get<Page<DeviceTemplateVersion>>(base(projectId)+'/device-templates/'+id+'/versions',{params:{limit:10,offset},signal})).data,
  instances:async(projectId:number,id:number,params:{q:string;limit:number;offset:number},signal?:AbortSignal)=>(await apiClient.get<Page<TemplateInstance>>(base(projectId)+'/device-templates/'+id+'/instances',{params,signal})).data,
  create:async(projectId:number,input:CreateTemplateInput)=>(await apiClient.post<Detail>(base(projectId)+'/device-templates',input)).data,
  publish:async(projectId:number,id:number,input:PublishTemplateVersionInput)=>(await apiClient.post<Detail>(base(projectId)+'/device-templates/'+id+'/versions',input)).data,
  archive:async(projectId:number,id:number,archived:boolean,expectedUpdatedAt:string)=>(await apiClient.put<DeviceTemplate>(base(projectId)+'/device-templates/'+id+'/archive',{archived,expectedUpdatedAt})).data,
  previewCreate:async(projectId:number,input:TemplateCreatePreviewInput)=>(await apiClient.post<TemplateCreatePreview>(base(projectId)+'/device-templates/create/preview',input)).data,
  applyCreate:async(projectId:number,input:TemplateCreateApplyInput)=>(await apiClient.post<TemplateApplyResult>(base(projectId)+'/device-templates/create/apply',input)).data,
  previewUpdate:async(projectId:number,input:TemplateUpdatePreviewInput)=>(await apiClient.post<TemplateUpdatePreview>(base(projectId)+'/device-templates/update/preview',input)).data,
  applyUpdate:async(projectId:number,input:TemplateUpdateApplyInput)=>(await apiClient.post<TemplateApplyResult>(base(projectId)+'/device-templates/update/apply',input)).data,
  binding:async(projectId:number,deviceId:number,signal?:AbortSignal)=>(await apiClient.get<DeviceTemplateBinding|null>(base(projectId)+'/devices/'+deviceId+'/template',{signal})).data,
  policy:async(projectId:number,signal?:AbortSignal)=>(await apiClient.get<SignalRulePolicy>(base(projectId)+'/signal-rules',{signal})).data,
  savePolicy:async(projectId:number,rules:SignalRule[],expectedUpdatedAt:string|null)=>(await apiClient.put<SignalRulePolicy>(base(projectId)+'/signal-rules',{rules,expectedUpdatedAt})).data,
  previewRules:async(projectId:number,deviceIds:number[])=>(await apiClient.post<SignalRulePreview>(base(projectId)+'/signal-rules/preview',{deviceIds})).data,
  applyRules:async(projectId:number,input:{deviceIds:number[];previewToken:string;requestKey:string})=>(await apiClient.post<{operationId:string;updated:number;devices:number}>(base(projectId)+'/signal-rules/apply',input)).data,
  signal:async(id:number,signal?:AbortSignal)=>(await apiClient.get<SignalDefinitionDTO>('/v2/signals/'+id,{signal})).data,
};
