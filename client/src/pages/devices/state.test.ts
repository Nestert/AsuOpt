import { deviceListState, deviceViewConfiguration, deviceViewParams, readViews } from './state';
describe('device URL state', () => {
  it('restores server paging and filters from a direct URL', () => {
    expect(deviceListState(new URLSearchParams('q=0001&deviceType=Клапан&noSystem=true&page=3&limit=100&sort=updatedAt&order=DESC'))).toEqual({ q: '0001', deviceType: 'Клапан', noSystem: true, limit: 100, offset: 200, sort: 'updatedAt', order: 'DESC' });
  });
  it('normalizes invalid paging/sorting/category and conflicting system filters', () => {
    expect(deviceListState(new URLSearchParams('page=-5&limit=500000&sort=DROP&order=bad&dataCategory=wrong&systemCode=ABC&noSystem=true'))).toEqual({ limit: 50, offset: 0, sort: 'posDesignation', order: 'ASC', systemCode: 'ABC' });
  });
  it('recovers gracefully from malformed saved views', () => {
    localStorage.setItem('views', '{broken'); expect(readViews('views')).toEqual([]);
    localStorage.setItem('views', JSON.stringify([{ name: 'КИП', search: 'dataCategory=kip', columns: ['posDesignation'] }, { name: 123 }]));
    expect(readViews('views')).toEqual([{ name: 'КИП', search: 'dataCategory=kip', columns: ['posDesignation'] }]);
  });
  it('restores engineering criteria, negative flags and facet selection in a direct URL', () => {
    const url = new URLSearchParams({ conditions: JSON.stringify([{ field: 'kip.article', operator: 'equals', value: '00123' }]), hasSignals: 'false', hasDocuments: 'true', facet: JSON.stringify({ field: 'cabinet', value: null }) });
    expect(deviceListState(url)).toMatchObject({ conditions: [{ field: 'kip.article', operator: 'equals', value: '00123' }], hasSignals: false, hasDocuments: true, facet: { field: 'cabinet', value: null } });
  });
  it('retains invalid criteria for server rejection instead of silently widening the selection', () => {
    expect(deviceListState(new URLSearchParams('conditions=bad&facet=bad'))).toMatchObject({ conditions: 'bad', facet: 'bad' });
  });
});

describe('server device view configuration', () => {
  it('round-trips list filters and columns without saving current pagination', () => {
    const start = new URLSearchParams({
      q: '0001', deviceType: 'Расходомер', hasSignals: 'false', hasDocuments: 'true',
      conditions: JSON.stringify([{ field: 'kip.article', operator: 'equals', value: '00123' }]),
      facet: JSON.stringify({ field: 'cabinet', value: null }), page: '3', sort: 'updatedAt', order: 'DESC',
    });
    const configuration = deviceViewConfiguration(start, ['posDesignation', 'kip.article'], 200);
    expect(configuration.success).toBe(true);
    if (!configuration.success) throw configuration.error;
    expect(configuration.data.columns).toEqual(['posDesignation', 'kip.article']);
    expect(deviceListState(deviceViewParams(configuration.data))).toEqual({ ...deviceListState(start, 200), offset: 0 });
  });

  it('keeps unsupported legacy configurations out of server saves', () => {
    expect(deviceViewConfiguration(new URLSearchParams('conditions=bad'), ['posDesignation']).success).toBe(false);
    expect(deviceViewConfiguration(new URLSearchParams(), ['posDesignation', 'unknown']).success).toBe(false);
  });
});
