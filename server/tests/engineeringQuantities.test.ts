import { previewEngineeringRange } from '../src/contracts/engineeringQuantities';

describe('engineering range preview', () => {
  it('preserves source text, parses decimal commas and distinguishes sign from a range separator', () => {
    const source = { rangeText: ' −0,5 – 1,25 ', unitText: 'МПа' };
    expect(previewEngineeringRange(source)).toEqual({
      status: 'candidate', source: { ...source, numericMin: null, numericMax: null },
      value: { min: -0.5, max: 1.25, unit: 'MPa', quantity: 'pressure', siUnit: 'Pa', siMin: -500000, siMax: 1250000 },
    });
    const cold = previewEngineeringRange({ rangeText: '-20--5', unitText: '°C' });
    expect(cold).toMatchObject({ value: { min: -20, max: -5, siUnit: 'K' } });
    if (cold.status !== 'candidate') throw new Error('Expected a temperature range');
    expect(cold.value.siMin).toBeCloseTo(253.15, 10);
    expect(cold.value.siMax).toBeCloseTo(268.15, 10);
  });

  it('leaves ambiguous unit cells, unfamiliar units, mixed scales and decreasing ranges for review', () => {
    expect(previewEngineeringRange({ rangeText: '0-1', unitText: '0-1' })).toMatchObject({ status: 'unknown_unit', source: { unitText: '0-1' } });
    expect(previewEngineeringRange({ rangeText: '0-1', unitText: 'mPa' })).toMatchObject({ status: 'unknown_unit' });
    expect(previewEngineeringRange({ rangeText: '0-20; 4-20', unitText: 'mA' })).toMatchObject({ status: 'ambiguous_range' });
    expect(previewEngineeringRange({ rangeText: '20…4', unitText: 'mA' })).toMatchObject({ status: 'invalid_range' });
    expect(previewEngineeringRange({ rangeText: null, unitText: 'm' })).toMatchObject({ status: 'missing_range' });
  });

  it('uses the explicitly entered bounds and reports a conflict with a different parsed range', () => {
    const entered = { rangeText: 'паспорт прибора', unitText: 'm3/h', numericMin: 0, numericMax: 7200 };
    expect(previewEngineeringRange(entered)).toMatchObject({ status: 'candidate', source: entered,
      value: { min: 0, max: 7200, siMin: 0, siMax: 2, siUnit: 'm³/s' } });
    expect(previewEngineeringRange({ ...entered, rangeText: '0–10' })).toMatchObject({ status: 'source_conflict', source: { numericMax: 7200 } });
    expect(previewEngineeringRange({ ...entered, numericMin: null })).toMatchObject({ status: 'incomplete_range' });
  });
});

test('recognizes the explicit bar unit without guessing a qualified pressure reference', () => {
  expect(previewEngineeringRange({ rangeText: '0-16', unitText: 'бар' }))
    .toMatchObject({ status: 'candidate', value: { unit: 'bar', siUnit: 'Pa', siMax: 1600000 } });
  expect(previewEngineeringRange({ rangeText: '0-16', unitText: 'бар (изб.)' })).toMatchObject({ status: 'unknown_unit' });
});
