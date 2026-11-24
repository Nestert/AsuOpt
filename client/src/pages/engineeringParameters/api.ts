import { apiClient } from '../../services/api';
import type { Page } from '../../../../server/src/contracts/devices';
import type {
  ConfirmEngineeringParameter, EngineeringParameterComparison, EngineeringParameterRevision, EngineeringParameterState, EngineeringSubject,
} from '../../../../server/src/contracts/engineeringParameters';

const path = (project: number) => `/v2/projects/${project}/engineering/parameters`;

export const engineeringParametersApi = {
  get: async (project: number, subject: EngineeringSubject, signal?: AbortSignal) =>
    (await apiClient.get<EngineeringParameterState>(path(project), { params: subject, signal })).data,
  confirm: async (project: number, subject: EngineeringSubject, body: ConfirmEngineeringParameter) =>
    (await apiClient.post<EngineeringParameterRevision>(path(project), body, { params: subject })).data,
  history: async (project: number, subject: EngineeringSubject, limit: number, offset: number, signal?: AbortSignal) =>
    (await apiClient.get<Page<EngineeringParameterRevision>>(path(project) + '/history', { params: { ...subject, limit, offset }, signal })).data,
  compare: async (project: number, left: EngineeringSubject, right: EngineeringSubject, signal?: AbortSignal) =>
    (await apiClient.get<EngineeringParameterComparison>(path(project) + '/compare', {
      params: { leftKind: left.kind, leftId: left.id, rightKind: right.kind, rightId: right.id }, signal,
    })).data,
};
