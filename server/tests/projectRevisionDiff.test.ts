import { compareProjectRevisionDevices as compare, type ProjectRevisionSnapshot } from '../src/services/ProjectRevisionDiff';

const snapshot = (projectId: number, devices: ProjectRevisionSnapshot['devices']): ProjectRevisionSnapshot => ({ projectId, devices });
const a = snapshot(1, [
  { id: 2, designation: '002', fields: { count: 0 } },
  { id: 1, designation: '001', fields: { description: 'До', parameters: { pressure: 4, range: [0, 10] } } },
  { id: 4, designation: '004', fields: { parameters: { a: 1, b: 2 } } },
]);
const b = snapshot(1, [
  { id: 4, designation: '004', fields: { parameters: { b: 2, a: 1 } } },
  { id: 3, designation: '002', fields: { count: 1 } },
  { id: 1, designation: '001А', fields: { description: 'После', parameters: { pressure: 4, range: [0, 10] } } },
]);

test('compares by stable ID even when another device takes a removed designation', () => {
  expect(compare(a, b)).toEqual([
    { deviceId: 1, kind: 'renamed', beforeDesignation: '001', afterDesignation: '001А', fields: [{ field: 'description', before: 'До', after: 'После' }] },
    { deviceId: 2, kind: 'removed', beforeDesignation: '002', afterDesignation: null, fields: [] },
    { deviceId: 3, kind: 'added', beforeDesignation: null, afterDesignation: '002', fields: [] },
  ]);
});

test('distinguishes null, missing and zero and preserves ordered arrays', () => {
  const before = snapshot(1, [{ id: 1, designation: '001', fields: { count: 0, note: null, range: [0, 10] } }]);
  const after = snapshot(1, [{ id: 1, designation: '001', fields: { range: [10, 0], count: null } }]);
  expect(compare(before, after)).toEqual([{ deviceId: 1, kind: 'modified', beforeDesignation: '001', afterDesignation: '001', fields: [
    { field: 'count', before: 0, after: null }, { field: 'note', before: null }, { field: 'range', before: [0, 10], after: [10, 0] },
  ] }]);
});

test('rejects numeric ID matches across projects and duplicate IDs within a snapshot', () => {
  expect(() => compare(a, { ...b, projectId: 2 })).toThrow(expect.objectContaining({ code: 'REVISION_PROJECT_MISMATCH' }));
  expect(() => compare(a, { ...b, devices: [b.devices[0], ...b.devices] })).toThrow(expect.objectContaining({ code: 'REVISION_DUPLICATE_DEVICE_ID' }));
});
