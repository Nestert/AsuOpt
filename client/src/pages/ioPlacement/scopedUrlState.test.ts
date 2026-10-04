import { randomUUID } from 'node:crypto';
Object.defineProperty(crypto, 'randomUUID', { value: randomUUID, configurable: true });
import { exportScopeSpec, proposalScopeSpec, scopePatch, readScopeUrl, scopeRecordKey } from './scopedUrlState';
import { ioProposalState, saveProposalRequest, readProposalRequest } from './ioProposalState';
import { ioExportState } from './IoExportPanel';
const uuid = (n: number) => '77777777-7777-4777-8777-' + String(n).padStart(12, '0');
function changed(url: URLSearchParams, values: Record<string, string | undefined>) { const next = new URLSearchParams(url); for (const [key, value] of Object.entries(values)) { if (value) next.set(key, value); else next.delete(key); } return next; }
beforeEach(() => { sessionStorage.clear(); localStorage.clear(); });
it('restores all 10000 selected devices from a short URL and retains prior history snapshots', () => {
  const raw = new URLSearchParams('ioExport=1&tab=channels'), ids = Array.from({ length: 10000 }, (_, index) => index + 1);
  const packed = changed(raw, scopePatch(raw, 2, exportScopeSpec, { ioExportMode: 'selected', ioExportIds: ids.join(',') }));
  expect(packed.toString().length).toBeLessThan(1800); expect(packed.has('ioExportIds')).toBe(false);
  expect(ioExportState(packed, 2).input).toMatchObject({ success: true, data: { scope: { mode: 'selected', deviceIds: ids } } });
  const next = changed(packed, scopePatch(packed, 2, exportScopeSpec, { ioExportIds: ids.slice(0, -1).join(',') }));
  expect(ioExportState(next, 2).selected).toHaveLength(9999); expect(ioExportState(packed, 2).selected).toEqual(ids);
  expect(ioExportState(packed, 3).valid).toBe(false);
});
it('preserves a long engineering filter and all 500 signal UUIDs without truncation', () => {
  const filter = { conditions: [{ field: 'device.cabinetName', operator: 'equals', value: 'Кириллица'.repeat(25) }, { field: 'device.lineNumber', operator: 'equals', value: 'Кириллица'.repeat(25) }] };
  const raw = new URLSearchParams('ioExport=1'), packed = changed(raw, scopePatch(raw, 2, exportScopeSpec, { ioExportMode: 'filter', ioExportFilter: JSON.stringify(filter) }));
  expect(packed.get('ioExportScope')).toBeTruthy(); expect(ioExportState(packed, 2).input).toMatchObject({ success: true, data: { scope: { filter } } });
  const ids = Array.from({ length: 500 }, (_, index) => uuid(index + 1)), proposal = new URLSearchParams('ioProposal=1');
  const compact = changed(proposal, scopePatch(proposal, 2, proposalScopeSpec, { ioProposalController: uuid(800), ioProposalIds: ids.join(','), ioProposalPartial: '1' }));
  expect(compact.toString().length).toBeLessThan(1800); expect(ioProposalState(compact, 2).input).toMatchObject({ success: true, data: { controllerId: uuid(800), instanceIds: ids, allowPartial: true } });
});
it('blocks missing, empty, corrupted, ambiguous and other-account snapshots instead of using all scope', () => {
  const url = new URLSearchParams({ ioExportScope: uuid(1) }); expect(ioExportState(url, 2).valid).toBe(false);
  sessionStorage.setItem(scopeRecordKey(2, 'export', uuid(1)), '{}'); expect(ioExportState(url, 2).valid).toBe(false);
  sessionStorage.setItem(scopeRecordKey(2, 'export', uuid(1)), '{bad'); expect(ioExportState(url, 2).valid).toBe(false);
  sessionStorage.setItem(scopeRecordKey(2, 'export', uuid(1)), JSON.stringify({ ioExportMode: 'selected', ioExportIds: '1,2' }));
  expect(ioExportState(url, 2).valid).toBe(true); url.set('ioExportMode', 'all'); expect(ioExportState(url, 2).valid).toBe(false); url.delete('ioExportMode');
  localStorage.setItem('user', JSON.stringify({ id: 8 })); expect(ioExportState(url, 2).valid).toBe(false);
});
it('reports storage exhaustion without changing a complete selection', () => {
  const raw = new URLSearchParams('ioExportMode=selected&ioExportIds=1,2'), write = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
  try { expect(() => scopePatch(raw, 2, exportScopeSpec, { ioExportIds: Array.from({ length: 10000 }, (_, i) => i + 1).join(',') })).toThrow('Выбор не изменён'); expect(raw.get('ioExportIds')).toBe('1,2'); } finally { write.mockRestore(); }
});
it('recovers only the exact validated apply body in the same project/account namespace', () => {
  const body = { controllerId: uuid(800), instanceIds: [uuid(1)], allowPartial: false, previewToken: 'a'.repeat(64), requestKey: uuid(2) };
  saveProposalRequest(2, body); expect(readProposalRequest(2, body.requestKey).body).toEqual(body); expect(readProposalRequest(3, body.requestKey).body).toBeUndefined();
  localStorage.setItem('user', JSON.stringify({ id: 8 })); expect(readProposalRequest(2, body.requestKey).issue).toBeDefined(); localStorage.removeItem('user');
  sessionStorage.setItem(scopeRecordKey(2, 'proposal-request', body.requestKey), JSON.stringify({ ...body, requestKey: uuid(3) })); expect(readProposalRequest(2, body.requestKey).body).toBeUndefined();
  sessionStorage.setItem(scopeRecordKey(2, 'proposal-request', body.requestKey), JSON.stringify({ ...body, actorId: 9 })); expect(readProposalRequest(2, body.requestKey).body).toBeUndefined();
});
it('rejects duplicate normalized UUIDs, invented partial flags and oversized signal selection', () => {
  expect(ioProposalState(new URLSearchParams({ ioProposalController: uuid(800), ioProposalIds: [uuid(1), uuid(1).toUpperCase()].join(',') }), 2).valid).toBe(false);
  expect(ioProposalState(new URLSearchParams('ioProposalPartial=true'), 2).valid).toBe(false);
  expect(ioProposalState(new URLSearchParams({ ioProposalIds: Array.from({ length: 501 }, (_, i) => uuid(i + 1)).join(',') }), 2).valid).toBe(false);
  expect(readScopeUrl(new URLSearchParams('ioProposalScope=invalid'), 2, proposalScopeSpec).issue).toBeDefined();
});
