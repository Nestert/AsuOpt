import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../services/api';
export const pilot = process.env.REACT_APP_PILOT !== '0';
export function usePilot() {
  return useQuery({
    queryKey: ['pilot'],
    enabled: pilot,
    staleTime: Infinity,
    queryFn: async () => (await apiClient.get<{ writable: boolean; unresolved: number; pdfTagSearch?: boolean }>('/pilot')).data,
  });
}
export const base = (project: number) => '/v2/projects/' + project + '/';
export function useProjectData<T>(
  project: number,
  path: string,
  params: Record<string, unknown> = {},
  enabled = true,
) {
  return useQuery({
    queryKey: ['project', project, 'engineering', path, params],
    enabled,
    refetchOnMount: 'always',
    queryFn: async ({ signal }) => (await apiClient.get<T>(base(project) + path, { signal, params })).data,
  });
}
export async function download(
  project: number,
  path: string,
  name: string,
  params: Record<string, unknown> = {},
) {
  const response = await apiClient.get(base(project) + path, { responseType: 'blob', params });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(response.data);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
export const physicalTypes = ['AI', 'AO', 'DI', 'DO'] as const;
export const signalTypes = [...physicalTypes, 'NET', 'VAR'] as const;
export type Summary = Record<(typeof signalTypes)[number], number> & {
  id: number;
  posDesignation: string;
  description?: string;
  deviceType: string;
  systemCode?: string;
  plcType?: string;
  category: 'kip' | 'zra' | 'unknown';
  revision: number;
};
export type Catalog = {
  signals: Array<{ id: number; type: string; name: string }>;
  documents: Array<{ documentId: number; name: string; version: number; versionId: number }>;
  kinds: Array<{ name: string }>;
};
export type Props = { project: number; readonly: boolean; admin: boolean };
