import type { ReleasePackageInput, ReleasePackageOptions, ReleasePackagePreview } from '../../../../server/src/contracts/revisionPackages';
import type { Page } from '../../../../server/src/contracts/devices';
import type { CreateRevisionInput, RelatedRevisionProject, RevisionComparisonDto, RevisionDetailDto, RevisionSummaryDto } from '../../../../server/src/contracts/revisions';
import { apiClient } from '../../services/api';
export type { CreateRevisionInput, RelatedRevisionProject, RevisionComparisonDto, RevisionDetailDto, RevisionFileDto, RevisionSummaryDto } from '../../../../server/src/contracts/revisions';
const path = (projectId: number) => `/v2/projects/${projectId}/revisions`;
const releasePath = (project: number, id: string) => `${path(project)}/${id}/package`;

async function blobRequest<T>(request: () => Promise<T>): Promise<T> {
  try { return await request(); }
  catch (error) {
    const response = (error as { response?: { data: unknown } }).response;
    if (response?.data instanceof Blob) {
      try { response.data = JSON.parse(await response.data.text()); } catch { /* unchanged non-JSON response */ }
    }
    throw error;
  }
}

export const revisionsApi = {
  list: async (projectId: number, limit: number, offset: number, signal?: AbortSignal) => (await apiClient.get<Page<RevisionSummaryDto>>(path(projectId), { params: { limit, offset }, signal })).data,
  detail: async (projectId: number, id: string, signal?: AbortSignal) => (await apiClient.get<RevisionDetailDto>(`${path(projectId)}/${id}`, { signal })).data,
  create: async (projectId: number, body: CreateRevisionInput, signal?: AbortSignal) => (await apiClient.post<RevisionDetailDto>(path(projectId), body, { signal })).data,
  related: async (projectId: number, signal?: AbortSignal) => (await apiClient.get<RelatedRevisionProject[]>(`${path(projectId)}/related-projects`, { signal })).data,
  compare: async (projectId: number, before: string, after: string, targetProjectId: number | undefined, signal?: AbortSignal) =>
    (await apiClient.get<RevisionComparisonDto>(`${path(projectId)}/${before}/compare/${after}`, { signal, params: targetProjectId === undefined ? undefined : { targetProjectId } })).data,
  download: async (projectId: number, id: string, versionId: number, signal?: AbortSignal) =>
    (await blobRequest(() => apiClient.get<Blob>(`${path(projectId)}/${id}/files/${versionId}`, { signal, responseType: 'blob' }))).data,
  packageOptions: async (project: number, id: string, params: { q: string; offset: number; limit: number }, signal: AbortSignal) =>
    (await apiClient.get<ReleasePackageOptions>(releasePath(project, id), { params, signal })).data,
  packagePreview: async (project: number, id: string, input: ReleasePackageInput, signal: AbortSignal) =>
    (await apiClient.post<ReleasePackagePreview>(releasePath(project, id) + '/preview', input, { signal })).data,
  packageDownload: async (project: number, id: string, input: ReleasePackageInput, revisionNumber: number, signal: AbortSignal) => {
    const { data, headers } = await blobRequest(() => apiClient.post<Blob>(releasePath(project, id), input, { signal, responseType: 'blob' }));
    const filename = /filename="?([a-z0-9_.-]+)(?:"|;|$)/i.exec(String(headers['content-disposition'] ?? ''))?.[1];
    const checksum = headers['x-revision-package-sha256'];
    return {
      blob: data, filename: filename ?? `release-${project}-rev${revisionNumber}-${input.template}.zip`,
      checksum: typeof checksum === 'string' && /^[a-f0-9]{64}$/.test(checksum) ? checksum : undefined,
    };
  },
};
