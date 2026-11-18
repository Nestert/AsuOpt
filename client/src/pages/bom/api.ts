import type { BomPage } from '../../../../server/src/contracts/bom';
import { apiClient } from '../../services/api';

export type BomScope = { q?: string; kind?: BomPage['items'][number]['kind'] };
const path = (project: number) => `/v2/projects/${project}/bom`;
export const bomApi = {
  list: async (project: number, params: BomScope & { limit: number; offset: number }, signal: AbortSignal) =>
    (await apiClient.get<BomPage>(path(project), { params, signal })).data,
  download: async (project: number, params: BomScope, signal: AbortSignal) => {
    try {
      const response = await apiClient.get<Blob>(path(project) + '/export', { params, signal, responseType: 'blob' });
      return { blob: response.data, filename: /filename="([A-Za-z0-9_.-]+)"/.exec(String(response.headers['content-disposition'] ?? ''))?.[1] ?? `bom-${project}.xlsx` };
    } catch (error) {
      const response = (error as { response?: { data: unknown } }).response;
      if (response?.data instanceof Blob) {
        try { response.data = JSON.parse(await response.data.text()); } catch { /* preserve the original response */ }
      }
      throw error;
    }
  },
};
