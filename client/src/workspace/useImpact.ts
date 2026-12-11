import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../services/api';
export function useImpact() {
  return useQuery({
    queryKey: ['impact-capabilities'],
    queryFn: async () => (await apiClient.get('/impact/capabilities')).data?.preview === true,
    retry: false,
    staleTime: Infinity,
    retryOnMount: false,
  });
}
