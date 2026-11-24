import { commissioningPlanContentSchema, type CommissioningAttemptReference } from '../src/contracts/commissioning';
import { commissioningCaseStatus } from '../src/services/commissioningStatus';

const attempt: CommissioningAttemptReference = {
  id: '877d4e10-4e42-45ef-81a6-75c7902cf601', sheetVersion: 1, outcome: 'passed',
};
const fingerprint = 'a'.repeat(64), changed = 'b'.repeat(64);

it('keeps the prior attempt for an unchanged case and reopens the changed case', () => {
  const previous = { fingerprint, status: 'passed' as const, attempt };
  expect(commissioningCaseStatus(fingerprint, previous)).toEqual({ status: 'passed', attempt });
  expect(commissioningCaseStatus(changed, previous)).toEqual({ status: 'retest', attempt });
  expect(commissioningCaseStatus(changed, undefined)).toEqual({ status: 'not_tested', attempt: null });
});

it('preserves any unresolved retest across a later revision and lets an actual new result supersede it', () => {
  const previous = { fingerprint, status: 'retest' as const, attempt };
  expect(commissioningCaseStatus(fingerprint, previous)).toEqual({ status: 'retest', attempt });
  const actual = { ...attempt, id: '66284dd7-a8f6-497e-a18c-36e20ae37712', sheetVersion: 2, outcome: 'failed' as const };
  expect(commissioningCaseStatus(fingerprint, previous, actual)).toEqual({ status: 'failed', attempt: actual });
});

it('requires stable distinct case IDs and preserves the release, signal and wiring UUIDs', () => {
  const id = '877d4e10-4e42-45ef-81a6-75c7902cf601';
  const input = { name: 'Испытания I/O', releaseId: id, cases: [{
    id, name: '0001 · вход', expected: 'Регистрация состояния', signalId: id, circuitId: id, requirement: null,
  }] };
  expect(commissioningPlanContentSchema.parse(input)).toEqual(input);
  expect(commissioningPlanContentSchema.safeParse({ ...input, cases: [...input.cases, ...input.cases] }).success).toBe(false);
});
