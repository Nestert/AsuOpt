import type { ProjectMember, ProjectRole } from '../../../../server/src/contracts/projectAccess';
import type { CreateRemark, CreateTask, ListRemarks, ListTasks, ProjectRemark, ProjectTask, UpdateRemark, UpdateTask } from '../../../../server/src/contracts/projectCollaboration';
import type { Page } from '../../../../server/src/contracts/devices';
import { apiClient } from '../../services/api';
import { projectKey } from '../../workspace/api';

const path = (project: number) => `/v2/projects/${project}`;
export const collaborationKey = (project: number) => [...projectKey(project), 'team'] as const;

export const teamApi = {
  members: async (project: number, limit: number, offset: number, signal?: AbortSignal) =>
    (await apiClient.get<Page<ProjectMember>>(path(project) + '/members', { params: { limit, offset }, signal })).data,
  invite: (project: number, body: { username: string; role: ProjectRole }) => apiClient.post(path(project) + '/members', body),
  memberRole: (project: number, userId: number, role: ProjectRole) => apiClient.put(path(project) + '/members/' + userId, { role }),
  removeMember: (project: number, userId: number) => apiClient.delete(path(project) + '/members/' + userId),
  tasks: async (project: number, params: ListTasks, signal?: AbortSignal) =>
    (await apiClient.get<Page<ProjectTask>>(path(project) + '/tasks', { params, signal })).data,
  createTask: (project: number, body: CreateTask) => apiClient.post(path(project) + '/tasks', body),
  updateTask: (project: number, id: string, body: UpdateTask) => apiClient.put(path(project) + '/tasks/' + id, body),
  remarks: async (project: number, params: ListRemarks, signal?: AbortSignal) =>
    (await apiClient.get<Page<ProjectRemark>>(path(project) + '/remarks', { params, signal })).data,
  createRemark: (project: number, body: CreateRemark) => apiClient.post(path(project) + '/remarks', body),
  updateRemark: (project: number, id: string, body: UpdateRemark) => apiClient.put(path(project) + '/remarks/' + id, body),
};
