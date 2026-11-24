import type { Page } from '../../../../server/src/contracts/devices';
import type {
  CommissioningAttemptDto, CommissioningReleaseSignal, CommissioningSheetDto,
  CommissioningSheetSummary, CommissioningSignalSearch, CreateCommissioning, ListCommissioning,
  RecordCommissioningAttempt, ReviseCommissioning,
} from '../../../../server/src/contracts/commissioning';
import { apiClient } from '../../services/api';
import { projectKey } from '../../workspace/api';

const path = (project: number) => `/v2/projects/${project}/commissioning-sheets`;
export const commissioningKey = (project: number) => [...projectKey(project), 'commissioning'] as const;
export const commissioningHref = (project: number) => `/projects/${project}/commissioning-sheets`;

export const commissioningApi = {
  list: async (project: number, params: ListCommissioning, signal?: AbortSignal) =>
    (await apiClient.get<Page<CommissioningSheetSummary>>(path(project), { params, signal })).data,
  detail: async (project: number, id: string, version: number | undefined, signal?: AbortSignal) =>
    (await apiClient.get<CommissioningSheetDto>(`${path(project)}/${id}${version === undefined ? '' : '/versions/' + version}`,
      { signal })).data,
  releaseSignals: async (project: number, id: string, params: CommissioningSignalSearch, signal?: AbortSignal) =>
    (await apiClient.get<Page<CommissioningReleaseSignal>>(`${path(project)}/releases/${id}/signals`, { params, signal })).data,
  create: async (project: number, body: CreateCommissioning) =>
    (await apiClient.post<CommissioningSheetSummary>(path(project), body)).data,
  revise: async (project: number, id: string, body: ReviseCommissioning) =>
    (await apiClient.post<CommissioningSheetSummary>(`${path(project)}/${id}/versions`, body)).data,
  record: async (project: number, id: string, caseId: string, body: RecordCommissioningAttempt) =>
    (await apiClient.post<CommissioningAttemptDto>(`${path(project)}/${id}/cases/${caseId}/attempts`, body)).data,
  versions: async (project: number, id: string, limit: number, offset: number, signal?: AbortSignal) =>
    (await apiClient.get<Page<CommissioningSheetSummary>>(`${path(project)}/${id}/versions`, { params: { limit, offset }, signal })).data,
  attempts: async (project: number, id: string, version: number, caseId: string, limit: number, offset: number, signal?: AbortSignal) =>
    (await apiClient.get<Page<CommissioningAttemptDto>>(`${path(project)}/${id}/versions/${version}/cases/${caseId}/attempts`,
      { params: { limit, offset }, signal })).data,
  export: async (project: number, id: string, version: number) => {
    try {
      return (await apiClient.get<Blob>(`${path(project)}/${id}/versions/${version}/export`, { responseType: 'blob' })).data;
    } catch (error) {
      const response = (error as { response?: { data: unknown } }).response;
      if (response?.data instanceof Blob) {
        try { response.data = JSON.parse(await response.data.text()); } catch { /* Leave other failures to the caller. */ }
      }
      throw error;
    }
  },
};
