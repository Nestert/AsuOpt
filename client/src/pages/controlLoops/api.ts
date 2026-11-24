import type { Page } from '../../../../server/src/contracts/devices';
import type { ControlLoopDetail, ControlLoopHistory, ControlLoopReview, ControlLoopSummary, ControlLoopVersion,
  ControlLoopVersionSummary, CreateControlLoop, ReviewControlLoop, SaveControlLoop } from '../../../../server/src/contracts/controlLoops';
import { apiClient } from '../../services/api';

const path = (project: number, id?: string) => `/v2/projects/${project}/control-loops${id ? '/' + id : ''}`;
export const controlLoopsApi = {
  list: async (project: number, params: { q: string; limit: number; offset: number }, signal?: AbortSignal) =>
    (await apiClient.get<Page<ControlLoopSummary>>(path(project), { params, signal })).data,
  detail: async (project: number, id: string, signal?: AbortSignal) =>
    (await apiClient.get<ControlLoopDetail>(path(project, id), { signal })).data,
  create: async (project: number, body: CreateControlLoop) =>
    (await apiClient.post<ControlLoopVersion>(path(project), body)).data,
  save: async (project: number, id: string, body: SaveControlLoop) =>
    (await apiClient.post<ControlLoopVersion>(path(project, id) + '/versions', body)).data,
  review: async (project: number, id: string, body: ReviewControlLoop) =>
    (await apiClient.post<ControlLoopReview>(path(project, id) + '/review', body)).data,
  versions: async (project: number, id: string, offset: number, signal?: AbortSignal) =>
    (await apiClient.get<Page<ControlLoopVersionSummary>>(path(project, id) + '/versions', { signal, params: { limit: 10, offset } })).data,
  historical: async (project: number, id: string, version: number, signal?: AbortSignal) =>
    (await apiClient.get<ControlLoopHistory>(path(project, id) + '/versions/' + version, { signal })).data,
  export: async (project: number, id: string, version: number) => {
    try { return (await apiClient.get<Blob>(path(project, id) + '/versions/' + version + '/export', { responseType: 'blob' })).data; }
    catch (error) {
      const response = (error as { response?: { data: unknown } }).response;
      if (response?.data instanceof Blob) {
        try { response.data = JSON.parse(await response.data.text()); } catch { /* Preserve other errors. */ }
      }
      throw error;
    }
  },
};
