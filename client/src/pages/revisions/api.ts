import type { Page } from '../../../../server/src/contracts/devices';
import type { CreateRevisionInput, RelatedRevisionProject, RevisionComparisonDto, RevisionDetailDto, RevisionSummaryDto } from '../../../../server/src/contracts/revisions';
import { apiClient } from '../../services/api';
export type { CreateRevisionInput, RelatedRevisionProject, RevisionComparisonDto, RevisionDetailDto, RevisionFileDto, RevisionSummaryDto } from '../../../../server/src/contracts/revisions';
const path = (projectId: number) => `/v2/projects/${projectId}/revisions`;
export const revisionsApi = {
  list: async (projectId: number, limit: number, offset: number, signal?: AbortSignal) => (await apiClient.get<Page<RevisionSummaryDto>>(path(projectId), { params: { limit, offset }, signal })).data,
  detail: async (projectId: number, id: string, signal?: AbortSignal) => (await apiClient.get<RevisionDetailDto>(`${path(projectId)}/${id}`, { signal })).data,
  create: async (projectId: number, body: CreateRevisionInput, signal?: AbortSignal) => (await apiClient.post<RevisionDetailDto>(path(projectId), body, { signal })).data,
  related: async (projectId: number, signal?: AbortSignal) => (await apiClient.get<RelatedRevisionProject[]>(`${path(projectId)}/related-projects`, { signal })).data,
  compare: async (projectId: number, before: string, after: string, targetProjectId: number | undefined, signal?: AbortSignal) =>
    (await apiClient.get<RevisionComparisonDto>(`${path(projectId)}/${before}/compare/${after}`, { signal, params: targetProjectId === undefined ? undefined : { targetProjectId } })).data,
  download: async (projectId: number, id: string, versionId: number, signal?: AbortSignal) => {
    try { return (await apiClient.get<Blob>(`${path(projectId)}/${id}/files/${versionId}`, { signal, responseType: 'blob' })).data; }
    catch (error) {
      const response = (error as { response?: { data: unknown } }).response;
      if (response?.data instanceof Blob) {
        try { response.data = JSON.parse(await response.data.text()); } catch { /* unchanged non-JSON response */ }
      }
      throw error;
    }
  },
};
