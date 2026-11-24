import type { Page } from '../../../../server/src/contracts/devices';
import type { CreateSavedDeviceView, RenameSavedDeviceView, SavedDeviceView, SavedDeviceViewScope } from '../../../../server/src/contracts/savedDeviceViews';
import { apiClient } from '../../services/api';

const path = (project: number) => `/v2/projects/${project}/device-views`;
export const savedDeviceViewsApi = {
  list: async (project: number, params: { scope: SavedDeviceViewScope; limit: number; offset: number }, signal: AbortSignal) =>
    (await apiClient.get<Page<SavedDeviceView>>(path(project), { params, signal })).data,
  create: async (project: number, input: CreateSavedDeviceView) =>
    (await apiClient.post<SavedDeviceView>(path(project), input)).data,
  rename: async (project: number, id: string, input: RenameSavedDeviceView) =>
    (await apiClient.put<SavedDeviceView>(`${path(project)}/${id}`, input)).data,
  remove: async (project: number, id: string, expectedVersion: number) => {
    await apiClient.delete(`${path(project)}/${id}`, { params: { expectedVersion } });
  },
};
