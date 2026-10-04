import type { DeviceFilters } from '../../workspace/api';
import { deviceFacetSchema, engineeringConditionsSchema } from '../../../../server/src/contracts/deviceFilters';
const sorts = ['posDesignation', 'deviceType', 'description', 'systemCode', 'updatedAt'];
export function deviceListState(params: URLSearchParams): DeviceFilters {
  const limit = [50, 100, 200].includes(Number(params.get('limit'))) ? Number(params.get('limit')) : 50;
  const page = Math.max(1, Math.min(1000000, Number(params.get('page')) || 1));
  const filters: DeviceFilters = { limit, offset: (Math.floor(page) - 1) * limit, sort: sorts.includes(params.get('sort') ?? '') ? params.get('sort')! : 'posDesignation', order: params.get('order') === 'DESC' ? 'DESC' : 'ASC' };
  for (const key of ['q', 'deviceType', 'dataCategory', 'systemCode'] as const) {
    const value = params.get(key); if (value && (key !== 'dataCategory' || ['kip', 'zra', 'unknown'].includes(value))) filters[key] = value;
  }
  if (params.get('noSystem') === 'true' && !filters.systemCode) filters.noSystem = true;
  const conditions = params.get('conditions');
  if (conditions) { try { const parsed = engineeringConditionsSchema.safeParse(JSON.parse(conditions)); if (parsed.success && parsed.data.length) filters.conditions = parsed.data; else filters.conditions = conditions; } catch { filters.conditions = conditions; } }
  for (const field of ['hasSignals', 'hasDocuments']) if (['true', 'false'].includes(params.get(field) ?? '')) filters[field] = params.get(field) === 'true';
  const facet = params.get('facet');
  if (facet) { try { const parsed = deviceFacetSchema.safeParse(JSON.parse(facet)); filters.facet = parsed.success ? parsed.data : facet; } catch { filters.facet = facet; } }
  return filters;
}
export const defaultColumns = ['posDesignation', 'deviceType', 'description', 'systemCode', 'dataCategory', 'signalCounts'];
export interface SavedView { name: string; search: string; columns: string[] }
export function readViews(key: string): SavedView[] {
  try { const views: unknown = JSON.parse(localStorage.getItem(key) ?? '[]'); return Array.isArray(views) ? views.filter((item): item is SavedView => !!item && typeof item.name === 'string' && typeof item.search === 'string' && Array.isArray(item.columns) && item.columns.every((column: unknown) => typeof column === 'string')) : []; } catch { return []; }
}
