import type { CommissioningAttemptReference, CommissioningCaseStatus } from '../contracts/commissioning';

type PriorResult = CommissioningCaseStatus & { fingerprint: string };

export function commissioningCaseStatus(fingerprint: string, previous: PriorResult | undefined,
  currentAttempt?: CommissioningAttemptReference): CommissioningCaseStatus {
  if (currentAttempt) return { status: currentAttempt.outcome, attempt: currentAttempt };
  if (!previous || previous.status === 'not_tested') return { status: 'not_tested', attempt: null };
  const status = previous.fingerprint === fingerprint ? previous.status : 'retest';
  return { status, attempt: previous.attempt };
}
