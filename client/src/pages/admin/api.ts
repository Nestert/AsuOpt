import { apiClient } from '../../services/api';
import type { MaintenanceApply, MaintenanceOverview, MaintenancePreview, MaintenanceResult, MaintenanceScope } from '../../../../server/src/contracts/maintenance';
export const maintenanceApi={
  overview:async(signal?:AbortSignal)=>(await apiClient.get<MaintenanceOverview>('/v2/admin/overview',{signal})).data,
  preview:async(scope:MaintenanceScope,signal?:AbortSignal)=>(await apiClient.post<MaintenancePreview>('/v2/admin/preview',scope,{signal})).data,
  apply:async(input:MaintenanceApply)=>(await apiClient.post<MaintenanceResult>('/v2/admin/apply',input)).data,
  recover:async()=>(await apiClient.post<MaintenanceOverview>('/v2/admin/files/recover',{})).data,
};
