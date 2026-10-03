import type { DeviceFilters } from '../../workspace/api';
const sorts = ['posDesignation', 'deviceType', 'description', 'systemCode', 'updatedAt'];
export function deviceListState(params: URLSearchParams): DeviceFilters {
  const limit = [50, 100, 200].includes(Number(params.get('limit'))) ? Number(params.get('limit')) : 50;
  const page = Math.max(1, Math.min(1000000, Number(params.get('page')) || 1));
  const filters: DeviceFilters = { limit, offset: (Math.floor(page) - 1) * limit, sort: sorts.includes(params.get('sort') ?? '') ? params.get('sort')! : 'posDesignation', order: params.get('order') === 'DESC' ? 'DESC' : 'ASC' };
  for (const key of ['q', 'deviceType', 'dataCategory', 'systemCode'] as const) {
    const value = params.get(key); if (value && (key !== 'dataCategory' || ['kip', 'zra', 'unknown'].includes(value))) filters[key] = value;
  }
  if (params.get('noSystem') === 'true' && !filters.systemCode) filters.noSystem = true;
  return filters;
}
export const defaultColumns = ['posDesignation', 'deviceType', 'description', 'systemCode', 'dataCategory', 'signalCounts'];
export interface SavedView { name: string; search: string; columns: string[] }
export function readViews(key: string): SavedView[] {
  try { const views: unknown = JSON.parse(localStorage.getItem(key) ?? '[]'); return Array.isArray(views) ? views.filter((item): item is SavedView => !!item && typeof item.name === 'string' && typeof item.search === 'string' && Array.isArray(item.columns) && item.columns.every((column: unknown) => typeof column === 'string')) : []; } catch { return []; }
}
