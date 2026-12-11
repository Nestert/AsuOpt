import { buildTree, filterRows, readFilters, type DeviceRow } from './registry';

const rows: DeviceRow[] = [
  {
    id: 1,
    posDesignation: 'ДАТЧИК',
    deviceType: 'Давление',
    kip: { id: 2, deviceReferenceId: 1, manufacturer: 'Завод' },
  },
  { id: 2, posDesignation: '001-PT', deviceType: 'Давление', systemCode: 'S1' },
  { id: 3, posDesignation: '001-PT-01', deviceType: 'Температура', systemCode: 'S1' },
  { id: 4, posDesignation: '001-PT-01', deviceType: 'Температура', systemCode: 'S2' },
];

test('system tree keeps missing codes independent of tags and includes all IDs', () => {
  const tree = buildTree(rows, false);
  expect(tree.groups.get('[""]')).toEqual([1]);
  expect(tree.groups.get('["S1"]')).toEqual([2, 3]);
  expect(tree.groups.get('["S1","Температура"]')).toEqual([3]);
});
test('designation hierarchy preserves Cyrillic, leading zeros, duplicates and prefix leaves', () => {
  const tree = buildTree(rows, true);
  expect(tree.groups.get('["001"]')).toEqual([2, 3, 4]);
  expect(JSON.stringify(tree.nodes)).toContain('ДАТЧИК');
  for (const row of rows) expect(JSON.stringify(tree.nodes)).toContain('"key":"d' + row.id + '"');
});
test('search, facets and invalid URLs cannot mix devices', () => {
  expect(filterRows(rows, 'завод', { dataType: ['kip'] })).toEqual([rows[0]]);
  expect(filterRows(rows, '001', { systemCode: ['S2'] })).toEqual([rows[3]]);
  expect(readFilters('{"unexpected":"a","systemCode":2}')).toEqual({});
  expect(readFilters('{broken')).toEqual({});
});
