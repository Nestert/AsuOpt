import { createHash } from 'crypto';
import { compareProjectEstimates, estimateProject } from '../src/services/ProjectEstimate';
import type { EstimatePrice, ProjectEstimateInput } from '../src/contracts/projectEstimate';

const key = (name: string) => createHash('sha256').update(name).digest('hex');
const sensor = key('sensor'), cable = key('cable'), unknown = key('unknown');
const bom = [{ key: sensor, quantity: 3 }, { key: cable, quantity: 12.25 }, { key: unknown, quantity: null }];
const price = (unitMinor: number, currency: string, vat: EstimatePrice['vat']) => ({ unitMinor, currency, vat, date: '2026-11-18', source: 'Предложение поставщика №007', conditions: 'Самовывоз' });
const variant = (): ProjectEstimateInput => ({
  name: 'Вариант 01',
  materials: [
    { key: sensor, price: price(70, 'RUB', 'included'), reserveBasisPoints: 2500, roundWhole: true },
    { key: cable, price: price(1001, 'RUB', 'excluded'), reserveBasisPoints: 1000, roundWhole: false },
    { key: unknown, price: price(100, 'RUB', 'included'), reserveBasisPoints: 0, roundWhole: false },
  ],
  extras: [{ id: 'EX01', name: 'Запасные наконечники', quantity: 3, price: null }],
  labor: [
    { id: 'L01', kind: 'assembly', name: 'Сборка', quantity: 2.5, price: price(15000, 'RUB', 'included') },
    { id: 'L02', kind: 'engineering', name: 'Проектирование', quantity: 1, price: price(10000, 'CNY', 'included') },
    { id: 'L03', kind: 'commissioning', name: 'Пусконаладка', quantity: 1, price: null },
  ],
});
test('reproduces line totals with separate reserve and preserves incomplete totals and independent currencies/VAT', () => {
  const result = estimateProject(bom, variant());
  expect(result.complete).toBe(false);
  expect(result.lines).toEqual(expect.arrayContaining([
    expect.objectContaining({ key: sensor, kind: 'materials', quantity: 3, amountMinor: '210' }),
    expect.objectContaining({ key: sensor, kind: 'reserve', quantity: 1, amountMinor: '70', reserveBasisPoints: 2500 }),
    expect.objectContaining({ key: cable, kind: 'materials', amountMinor: '12262' }),
    expect.objectContaining({ key: cable, kind: 'reserve', quantity: 1.225, amountMinor: '1226' }),
    expect.objectContaining({ key: unknown, quantity: null, amountMinor: null, issue: 'unknownQuantity' }),
    expect.objectContaining({ key: 'EX01', amountMinor: null, issue: 'unknownPrice' }),
    expect.objectContaining({ key: 'L01', kind: 'assembly', amountMinor: '37500' }),
    expect.objectContaining({ key: 'L02', kind: 'engineering', amountMinor: '10000' }),
    expect.objectContaining({ key: 'L03', kind: 'commissioning', amountMinor: null }),
  ]));
  expect(result.subtotals).toEqual(expect.arrayContaining([
    { currency: 'RUB', vat: 'included', knownAmountMinor: '37780' },
    { currency: 'RUB', vat: 'excluded', knownAmountMinor: '13488' },
    { currency: 'CNY', vat: 'included', knownAmountMinor: '10000' },
  ]));
});

test('shows variant additions, removals and only comparable changes in known subtotals', () => {
  const before = estimateProject(bom, variant());
  const next = variant(); next.materials[0].price!.unitMinor = 83; next.extras = [];
  next.labor[1].price = price(10000, 'USD', 'included');
  const after = estimateProject(bom, next);
  const change = compareProjectEstimates(before, after);
  expect(change.totalsComparable).toBe(false);
  expect(change.subtotals).toContainEqual({ currency: 'RUB', vat: 'included', beforeMinor: '37780', afterMinor: '37832', knownDeltaMinor: '52' });
  expect(change.subtotals.find((row: { currency: string }) => row.currency === 'CNY')).toMatchObject({ beforeMinor: '10000', afterMinor: null, knownDeltaMinor: null });
  expect(change.lines).toContainEqual(expect.objectContaining({ key: 'EX01', change: 'removed' }));
});

test('keeps absent pricing visible, permits quoted zero and rejects unknown or duplicate material keys', () => {
  const input = variant();
  input.materials = [{ ...input.materials[0], price: price(0, 'RUB', 'included') }];
  const result = estimateProject(bom, input);
  expect(result.lines).toContainEqual(expect.objectContaining({ key: sensor, amountMinor: '0', issue: null }));
  expect(result.lines).toContainEqual(expect.objectContaining({ key: cable, amountMinor: null, issue: 'unknownPrice' }));
  expect(() => estimateProject(bom, { ...input, materials: [...input.materials, input.materials[0]] })).toThrow();
  expect(() => estimateProject(bom, { ...input, materials: [{ ...input.materials[0], key: key('foreign') }] })).toThrow(expect.objectContaining({ code: 'BOM_LINE_NOT_FOUND' }));
});
