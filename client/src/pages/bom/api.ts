import type { z } from 'zod';
import type { applyEstimatePricesSchema, createEstimateVariantSchema, EstimatePricePreview, EstimateVariantDto, EstimateVariantPage, updateEstimateVariantSchema } from '../../../../server/src/contracts/estimateVariants';
import type { EstimateComparisonDto, ProjectEstimateDto, ProjectEstimateInput } from '../../../../server/src/contracts/projectEstimate';
import type { BomMaterialLookup, BomPage } from '../../../../server/src/contracts/bom';
import { apiClient } from '../../services/api';

export type BomScope = { q?: string; kind?: BomPage['items'][number]['kind'] };
const path = (project: number) => `/v2/projects/${project}/bom`;
async function downloadFile(request: () => Promise<{ data: Blob; headers: Record<string, unknown> }>, fallback: string) {
  try {
    const { data, headers } = await request();
    return { blob: data, filename: /filename="([A-Za-z0-9_.-]+)"/.exec(String(headers['content-disposition'] ?? ''))?.[1] ?? fallback };
  } catch (error) {
    const response = (error as { response?: { data: unknown } }).response;
    if (response?.data instanceof Blob) {
      try { response.data = JSON.parse(await response.data.text()); } catch { /* preserve the original response */ }
    }
    throw error;
  }
}

export const bomApi = {
  lookup: async (project: number, keys: string[], signal: AbortSignal) =>
    (await apiClient.post<BomMaterialLookup>(path(project) + '/materials/lookup', { keys }, { signal })).data,
  list: async (project: number, params: BomScope & { limit: number; offset: number }, signal: AbortSignal) =>
    (await apiClient.get<BomPage>(path(project), { params, signal })).data,
  download: (project: number, params: BomScope, signal: AbortSignal) =>
    downloadFile(() => apiClient.get<Blob>(path(project) + '/export', { params, signal, responseType: 'blob' }), `bom-${project}.xlsx`),
};

const variantsPath = (project: number) => path(project) + '/variants';
export const estimateApi = {
  list: async (project: number, limit: number, offset: number, signal: AbortSignal) =>
    (await apiClient.get<EstimateVariantPage>(variantsPath(project), { params: { limit, offset }, signal })).data,
  detail: async (project: number, id: string, signal: AbortSignal) =>
    (await apiClient.get<EstimateVariantDto>(variantsPath(project) + '/' + id, { signal })).data,
  create: async (project: number, body: z.output<typeof createEstimateVariantSchema>, signal: AbortSignal) =>
    (await apiClient.post<EstimateVariantDto>(variantsPath(project), body, { signal })).data,
  update: async (project: number, id: string, body: z.output<typeof updateEstimateVariantSchema>, signal: AbortSignal) =>
    (await apiClient.put<EstimateVariantDto>(variantsPath(project) + '/' + id, body, { signal })).data,
  calculate: async (project: number, content: ProjectEstimateInput, signal: AbortSignal) =>
    (await apiClient.post<ProjectEstimateDto>(path(project) + '/estimate', content, { signal })).data,
  compare: async (project: number, before: ProjectEstimateInput, after: ProjectEstimateInput, signal: AbortSignal) =>
    (await apiClient.post<EstimateComparisonDto>(path(project) + '/estimate/compare', { before, after }, { signal })).data,
  download: (project: number, content: ProjectEstimateInput, signal: AbortSignal) =>
    downloadFile(() => apiClient.post<Blob>(path(project) + '/estimate/export', content, { signal, responseType: 'blob' }), `estimate-${project}.xlsx`),
  previewPrices: async (project: number, id: string, csv: string, signal: AbortSignal) =>
    (await apiClient.post<EstimatePricePreview>(variantsPath(project) + '/' + id + '/prices/preview', { csv }, { signal })).data,
  applyPrices: async (project: number, id: string, body: z.output<typeof applyEstimatePricesSchema>, signal: AbortSignal) =>
    (await apiClient.post<EstimateVariantDto>(variantsPath(project) + '/' + id + '/prices/apply', body, { signal })).data,
};
