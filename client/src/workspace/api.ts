import { apiClient } from '../services/api';
import type { Project } from '../interfaces/Project';
import type { ProjectDTO, CreateProjectInput, UpdateProjectInput, CopyProjectInput, CopyProjectResult } from '../../../server/src/contracts/projects';
import type { DeviceDTO, DeviceDetail, Page, DeviceGroup, SignalCounts, SignalDefinition, CreateDeviceInput, UpdateDeviceInput, BatchInput, BatchPreview, AutoAssignInput, SignalDefinitionDTO, SignalDefinitionPatch } from '../../../server/src/contracts/devices';
export type * from '../../../server/src/contracts/devices';
import type { DeviceFacet, DeviceFacetGroup, EngineeringCondition } from '../../../server/src/contracts/deviceFilters';
export type DeviceFilters = Record<string, string | number | boolean | EngineeringCondition[] | DeviceFacet>;
const path = (projectId: number) => `/v2/projects/${projectId}`;
export const workspaceApi = {
  projects: async (signal?: AbortSignal) => (await apiClient.get<Project[]>('/projects', { signal })).data,
  projectList: async (params: DeviceFilters, signal?: AbortSignal) => (await apiClient.get<Page<ProjectDTO>>('/v2/projects', { params, signal })).data,
  projectDetail: async (projectId: number, signal?: AbortSignal) => (await apiClient.get<ProjectDTO>(path(projectId), { signal })).data,
  createProject: async (body: CreateProjectInput) => (await apiClient.post<ProjectDTO>('/v2/projects', body)).data,
  updateProject: async (id: number, body: UpdateProjectInput) => (await apiClient.put<ProjectDTO>(path(id), body)).data,
  copyProject: async (id: number, body: CopyProjectInput, template = false) => (await apiClient.post<CopyProjectResult>(template ? `/v2/projects/from-template/${id}` : `${path(id)}/copy`, body)).data,
  authConfig: async (signal?: AbortSignal) => (await apiClient.get<{ publicRegistration: boolean }>('/auth/config', { signal })).data,
  list: async (projectId: number, params: DeviceFilters, signal?: AbortSignal) => (await apiClient.get<Page<DeviceDTO>>(`${path(projectId)}/devices`, { params: { ...params, ...(typeof params.facet === 'object' ? { facet: JSON.stringify(params.facet) } : {}), ...(Array.isArray(params.conditions) ? { conditions: JSON.stringify(params.conditions) } : {}) }, signal })).data,
  groups: async (projectId: number, signal?: AbortSignal) => (await apiClient.get<DeviceGroup[]>(`${path(projectId)}/devices/groups`, { signal })).data,
  facets: async (projectId: number, field: DeviceFacet['field'], signal?: AbortSignal) => (await apiClient.get<DeviceFacetGroup[]>(`${path(projectId)}/devices/facets`, { params: { field }, signal })).data,
  detail: async (projectId: number, deviceId: number, signal?: AbortSignal) => (await apiClient.get<DeviceDetail>(`${path(projectId)}/devices/${deviceId}`, { signal })).data,
  summary: async (projectId: number, signal?: AbortSignal) => (await apiClient.get<SignalCounts>(`${path(projectId)}/signals/summary`, { signal })).data,
  signals: async (signal?: AbortSignal) => (await apiClient.get<SignalDefinition[]>('/signals', { signal })).data,
  signalCatalog: async (params: DeviceFilters, signal?: AbortSignal) => (await apiClient.get<Page<SignalDefinitionDTO>>('/v2/signals', { params, signal })).data,
  projectSignals: async (projectId: number, params: DeviceFilters, signal?: AbortSignal) => (await apiClient.get<Page<SignalDefinitionDTO>>(`${path(projectId)}/signals`, { params, signal })).data,
  createSignal: async (body: SignalDefinitionPatch) => (await apiClient.post<SignalDefinitionDTO>('/v2/signals', body)).data,
  updateSignal: async (signalId: number, body: SignalDefinitionPatch) => (await apiClient.put<SignalDefinitionDTO>(`/v2/signals/${signalId}`, body)).data,
  removeSignal: async (signalId: number) => { await apiClient.delete(`/v2/signals/${signalId}`); },
  create: async (projectId: number, body: CreateDeviceInput) => (await apiClient.post<DeviceDetail>(`${path(projectId)}/devices`, body)).data,
  update: async (projectId: number, deviceId: number, body: UpdateDeviceInput) => (await apiClient.put<DeviceDetail>(`${path(projectId)}/devices/${deviceId}`, body)).data,
  remove: async (projectId: number, deviceId: number, expectedUpdatedAt: string | null) => { await apiClient.delete(`${path(projectId)}/devices/${deviceId}`, { data: { expectedUpdatedAt } }); },
  assign: async (projectId: number, deviceId: number, signalId: number, count: number) => (await apiClient.put<DeviceDetail>(`${path(projectId)}/devices/${deviceId}/signals/${signalId}`, { count })).data,
  unassign: async (projectId: number, deviceId: number, signalId: number) => { await apiClient.delete(`${path(projectId)}/devices/${deviceId}/signals/${signalId}`, { data: {} }); },
  preview: async (projectId: number, body: BatchInput) => (await apiClient.post<BatchPreview>(`${path(projectId)}/devices/batch/preview`, body)).data,
  apply: async (projectId: number, body: BatchInput & { previewToken: string }) => (await apiClient.post<{ updated: number }>(`${path(projectId)}/devices/batch/apply`, body)).data,
  autoAssign: async (projectId: number, body: AutoAssignInput) => (await apiClient.post<{ created: number; preserved: number }>(`${path(projectId)}/signals/auto-assign`, body)).data,
};
export interface WorkspaceError { message: string; code?: string; requestId?: string; fieldErrors?: Record<string, string[]> }
export function workspaceError(error: unknown): WorkspaceError {
  const response = (error as { response?: { data?: { error?: WorkspaceError; message?: string } } })?.response?.data;
  return response?.error ?? { message: response?.message ?? (error instanceof Error ? error.message : 'Не удалось выполнить запрос') };
}
export const projectKey = (id: number) => ['project', id] as const;
