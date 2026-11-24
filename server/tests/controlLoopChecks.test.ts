import { controlLoopContentSchema, type ControlLoopRule } from '../src/contracts/controlLoops';
import type { SignalRangeReference } from '../src/contracts/engineeringParameters';
import { checkControlLoop } from '../src/services/controlLoopChecks';

const pressure = '743d26e0-9db7-45ed-818a-e2979aaf5040';
const command = '743d26e0-9db7-45ed-818a-e2979aaf5041';
const first = '2b636e8d-fea6-4292-90f9-a7dd6189a897';
const second = '2b636e8d-fea6-4292-90f9-a7dd6189a898';

function row(overrides: Partial<ControlLoopRule> = {}): ControlLoopRule {
  return {
    id: first, kind: 'interlock', name: 'Ограничение давления', mode: null, delayMs: 1000, reset: 'manual',
    condition: { kind: 'threshold', signalId: pressure, operator: 'gte', value: 1, unit: 'MPa' },
    action: { kind: 'state', signalId: command, value: false },
    ...overrides,
  };
}

const signals = new Map<string, SignalRangeReference>([
  [pressure, { id: pressure, deviceId: 7, label: 'PT-101', ioType: 'AI', range: {
    id: 'b42699c0-f8b4-46ea-946f-1bae2c3e6d6a', state: 'confirmed', value: {
      min: 0, max: 12, unit: 'bar', siMin: 0, siMax: 1200000, quantity: 'pressure', siUnit: 'Pa',
    },
  } }],
  [command, { id: command, deviceId: 7, label: 'XV-101', ioType: 'DO', range: null }],
]);

function content(rules: ControlLoopRule[]) {
  return {
    name: 'Подача воды', source: { title: 'Требования', revision: '01', documentVersionId: null },
    deviceIds: [7], signalIds: [pressure, command], rules,
  };
}

it('uses the current confirmed range across compatible units and warns when it needs review', () => {
  expect(checkControlLoop(content([row()]), signals)).toEqual([]);
  const stale = new Map(signals);
  const reference = stale.get(pressure)!;
  stale.set(pressure, { ...reference, range: { ...reference.range!, state: 'stale' } });
  expect(checkControlLoop(content([row()]), stale)).toMatchObject([{ code: 'range_unconfirmed', ruleId: first }]);
});

it('reports missing links, incompatible units, and a threshold beyond the confirmed range', () => {
  const missing = new Map(signals);
  missing.delete(command);
  const wrongUnit = row({ condition: { kind: 'threshold', signalId: pressure, operator: 'gte', value: 1, unit: 'mA' } });
  expect(checkControlLoop(content([wrongUnit]), missing)).toEqual(expect.arrayContaining([
    expect.objectContaining({ code: 'signal_missing', signalId: command }),
    expect.objectContaining({ code: 'unit_incompatible', ruleId: first }),
  ]));
  const outside = row({ condition: { kind: 'threshold', signalId: pressure, operator: 'gte', value: 1.3, unit: 'MPa' } });
  expect(checkControlLoop(content([outside]), signals)).toMatchObject([{ code: 'outside_range', ruleId: first }]);
});

it('only flags opposing commands if their modes and conditions can overlap', () => {
  const primary = row({ mode: 'Работа' });
  const opposing = row({ id: second, mode: 'работа', action: { kind: 'state', signalId: command, value: true },
    condition: { kind: 'threshold', signalId: pressure, operator: 'lte', value: 10, unit: 'bar' } });
  expect(checkControlLoop(content([primary, opposing]), signals)).toMatchObject([{ code: 'opposing_commands', ruleId: first, otherRuleId: second }]);
  expect(checkControlLoop(content([primary, { ...opposing, mode: 'Ремонт' }]), signals)).toEqual([]);
  expect(checkControlLoop(content([primary, { ...opposing,
    condition: { kind: 'threshold', signalId: pressure, operator: 'lt', value: 10, unit: 'bar' },
  }]), signals)).toEqual([]);
});

it('refuses conditions outside the linked signals and duplicate row IDs', () => {
  expect(controlLoopContentSchema.safeParse({ ...content([row()]), signalIds: [command] }).success).toBe(false);
  expect(controlLoopContentSchema.safeParse(content([row(), row()])).success).toBe(false);
});
