import { apiClient } from '../../services/api';
import type { SignalDetailApplyInput, SignalDetailInput, SignalDetailPreview, SignalDetailResult, SignalInstanceDto, SignalInstanceListInput, SignalInstancePage, SignalInstancePatch, SignalInstanceReviewInput, SignalInstanceSummary, SignalUndetailInput } from '../../../../server/src/contracts/signalInstances';
const path=(project:number)=>`/v2/projects/${project}/signal-instances`;
export const signalInstancesApi={
  list:async(project:number,params:SignalInstanceListInput,signal?:AbortSignal)=>(await apiClient.get<SignalInstancePage>(path(project),{params,signal})).data,
  get:async(project:number,id:string,signal?:AbortSignal)=>(await apiClient.get<SignalInstanceDto>(path(project)+'/'+id,{signal})).data,
  summary:async(project:number,signal?:AbortSignal)=>(await apiClient.get<SignalInstanceSummary>(path(project)+'/summary',{signal})).data,
  preview:async(project:number,body:SignalDetailInput)=>(await apiClient.post<SignalDetailPreview>(path(project)+'/detail/preview',body)).data,
  detail:async(project:number,body:SignalDetailApplyInput)=>(await apiClient.post<SignalDetailResult>(path(project)+'/detail/apply',body)).data,
  update:async(project:number,id:string,body:SignalInstancePatch)=>(await apiClient.put<SignalInstanceDto>(path(project)+'/'+id,body)).data,
  review:async(project:number,id:string,body:SignalInstanceReviewInput)=>(await apiClient.post<SignalInstanceDto>(path(project)+'/'+id+'/review',body)).data,
  undetail:async(project:number,id:string,body:SignalUndetailInput)=>(await apiClient.post<{removedId:string}>(path(project)+'/'+id+'/undetail',body)).data,
};
