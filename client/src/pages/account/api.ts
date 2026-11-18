import { useQuery } from '@tanstack/react-query';
import type {
  AccountPreferencesDto, AccountProfileDto, AccountSessionsPage, AccountUserDto, AdminUsersList, ChangePassword,
  CreateAccountUser, RevokeAccountSessions, UpdateAccountPreferences, UpdateAccountUser,
} from '../../../../server/src/contracts/accounts';
import type { Page } from '../../../../server/src/contracts/devices';
import { useAuth } from '../../contexts/AuthContext';
import { apiClient } from '../../services/api';

const account = '/v2/account';
const users = '/v2/admin/users';
export const accountProfileKey = (userId: number | undefined) => ['account', userId, 'profile'] as const;
export const accountSessionKey = (userId: number) => ['account', userId, 'sessions'] as const;
export const adminUsersKey = (userId: number) => ['account', userId, 'admin-users'] as const;

export const accountApi = {
  profile: async (signal: AbortSignal) => (await apiClient.get<AccountProfileDto>(account, { signal })).data,
  preferences: async (input: UpdateAccountPreferences, signal: AbortSignal) =>
    (await apiClient.put<AccountPreferencesDto>(account + '/preferences', input, { signal })).data,
  password: async (input: ChangePassword, signal: AbortSignal) => { await apiClient.post(account + '/password', input, { signal }); },
  sessions: async (limit: number, offset: number, signal: AbortSignal) =>
    (await apiClient.get<AccountSessionsPage>(account + '/sessions', { params: { limit, offset }, signal })).data,
  revoke: async (scope: RevokeAccountSessions['scope'], signal: AbortSignal) =>
    (await apiClient.post<{ revoked: number }>(account + '/sessions/revoke', { scope }, { signal })).data,
  revokeOne: async (id: string, signal: AbortSignal) => { await apiClient.delete(account + '/sessions/' + id, { signal }); },
  users: async (params: AdminUsersList, signal: AbortSignal) =>
    (await apiClient.get<Page<AccountUserDto>>(users, { params, signal })).data,
  create: async (input: CreateAccountUser, signal: AbortSignal) =>
    (await apiClient.post<AccountUserDto>(users, input, { signal })).data,
  update: async (id: number, input: UpdateAccountUser, signal: AbortSignal) =>
    (await apiClient.put<AccountUserDto>(users + '/' + id, input, { signal })).data,
  revokeUser: async (id: number, signal: AbortSignal) =>
    (await apiClient.post<{ revoked: number }>(users + '/' + id + '/sessions/revoke', undefined, { signal })).data,
};

export function useAccountProfile() {
  const { user } = useAuth();
  return useQuery({ queryKey: accountProfileKey(user?.id), queryFn: ({ signal }) => accountApi.profile(signal),
    enabled: Boolean(user), retry: false });
}
