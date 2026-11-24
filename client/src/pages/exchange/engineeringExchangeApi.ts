import { apiClient } from '../../services/api';
import type { ExchangeFormat, ExchangeOptions, ExchangePreview, ExchangeSettings } from '../../../../server/src/contracts/engineeringExchange';

const resource = (project: number) => `/v2/projects/${project}/engineering-exchange`;
export const engineeringExchangeApi = {
  options: async (project: number, revisionId: string | undefined, offset: number, signal: AbortSignal) =>
    (await apiClient.get<ExchangeOptions>(resource(project), { params: { revisionId, offset, limit: 100 }, signal })).data,
  preview: async (project: number, settings: ExchangeSettings, offset: number, signal: AbortSignal) =>
    (await apiClient.get<ExchangePreview>(resource(project) + '/preview', { params: { ...settings, offset, limit: 25 }, signal })).data,
  download: async (project: number, settings: ExchangeSettings, format: ExchangeFormat, fingerprint: string, allowPartial: boolean, signal: AbortSignal) => {
    try {
      const response = await apiClient.get<Blob>(resource(project) + '/download', {
        params: { ...settings, format, fingerprint, allowPartial }, responseType: 'blob', signal,
      });
      const filename = /filename="?([A-Za-z0-9_.-]+)(?:"|;|$)/i.exec(String(response.headers['content-disposition'] ?? ''))?.[1]
        ?? `${format}-${project}.${format === 'masterscada' ? 'xml' : 'xlsx'}`;
      return { blob: response.data, filename };
    } catch (error) {
      const response = (error as { response?: { data: unknown } }).response;
      if (response?.data instanceof Blob) {
        try { response.data = JSON.parse(await response.data.text()); } catch { /* Use the original request error. */ }
      }
      throw error;
    }
  },
};
