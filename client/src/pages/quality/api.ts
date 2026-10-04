import { apiClient } from '../../services/api';
import type { Page } from '../../../../server/src/contracts/devices';
import type { QualityPolicy, QualityReport, QualityRule } from '../../../../server/src/contracts/quality';
const path = (projectId: number) => `/v2/projects/${projectId}/quality`;
export interface SavedQualityRun { id: string; fingerprint: string; createdBy: number; createdAt: string }
export interface QualityRunDetail { id: string; report: QualityReport; stale: boolean; currentFingerprint: string }
export const qualityApi = {
  report: async (projectId: number, params: { limit: number; offset: number; severity?: string; showExcluded: boolean }, signal?: AbortSignal) => (await apiClient.get<QualityReport>(path(projectId), { params, signal })).data,
  policy: async (projectId: number, signal?: AbortSignal) => (await apiClient.get<QualityPolicy>(`${path(projectId)}/policy`, { signal })).data,
  savePolicy: async (projectId: number, rules: QualityRule[], expectedUpdatedAt: string | null) => (await apiClient.put<QualityPolicy>(`${path(projectId)}/policy`, { rules, expectedUpdatedAt })).data,
  exclude: async (projectId: number, deviceId: number, ruleId: string, reason: string) => { await apiClient.put(`${path(projectId)}/devices/${deviceId}/exclusions`, { ruleId, reason }); },
  unexclude: async (projectId: number, deviceId: number, ruleId: string) => { await apiClient.delete(`${path(projectId)}/devices/${deviceId}/exclusions/${encodeURIComponent(ruleId)}`); },
  saveRun: async (projectId: number) => (await apiClient.post<{ id: string; report: QualityReport }>(`${path(projectId)}/runs`, {})).data,
  runs: async (projectId: number, offset: number, signal?: AbortSignal) => (await apiClient.get<Page<SavedQualityRun>>(`${path(projectId)}/runs`, { params: { limit: 10, offset }, signal })).data,
  run: async (projectId: number, id: string, signal?: AbortSignal) => (await apiClient.get<QualityRunDetail>(`${path(projectId)}/runs/${id}`, { signal })).data,
  download: async (projectId: number, signal?: AbortSignal) => {
    try { return (await apiClient.get<Blob>(`${path(projectId)}/export`, { responseType: 'blob', signal })).data; }
    catch (error) { const response = (error as { response?: { data: unknown } }).response; if (response?.data instanceof Blob) { try { response.data = JSON.parse(await response.data.text()); } catch {} } throw error; }
  },
};
