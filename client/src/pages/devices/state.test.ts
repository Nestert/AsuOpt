import { deviceListState, readViews } from './state';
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
});
