import { defaultAccountPreferences, type AccountPreferences } from '../../../../server/src/contracts/accounts';
import type { DeviceFilters } from '../../workspace/api';
import { deviceFacetSchema, deviceTableSortSchema, engineeringConditionsSchema } from '../../../../server/src/contracts/deviceFilters';
import { savedDeviceConfigurationSchema, type SavedDeviceConfiguration } from '../../../../server/src/contracts/savedDeviceViews';
const pageSizes = [50, 100, 200] as const;
export function devicePageSize(params: URLSearchParams) {
  return pageSizes.find(size => size === Number(params.get('limit')));
}
export function deviceListState(params: URLSearchParams, defaultSize: AccountPreferences['devicePageSize'] = defaultAccountPreferences.devicePageSize): DeviceFilters {
  const limit = devicePageSize(params) ?? defaultSize;
  const page = Math.max(1, Math.min(1000000, Number(params.get('page')) || 1));
  const filters: DeviceFilters = { limit, offset: (Math.floor(page) - 1) * limit, sort: deviceTableSortSchema.safeParse(params.get('sort')).data ?? 'posDesignation', order: params.get('order') === 'DESC' ? 'DESC' : 'ASC' };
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

export function deviceViewConfiguration(params: URLSearchParams, columns: string[], defaultSize?: AccountPreferences['devicePageSize']) {
  const { sort, order, limit, offset: _offset, ...filter } = deviceListState(params, defaultSize);
  return savedDeviceConfigurationSchema.safeParse({ filter, sort, order, pageSize: limit, columns });
}

export function deviceViewParams(configuration: SavedDeviceConfiguration) {
  const { filter, sort, order, pageSize } = configuration;
  const params = new URLSearchParams({ sort, order, limit: String(pageSize) });
  for (const [name, value] of Object.entries(filter)) {
    if (value === undefined || (name === 'noSystem' && value === false)) continue;
    params.set(name, typeof value === 'object' ? JSON.stringify(value) : String(value));
  }
  return params;
}
