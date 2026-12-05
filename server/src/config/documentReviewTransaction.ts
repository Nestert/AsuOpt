import { Transaction } from 'sequelize';
import { sequelize } from './database';

// Serialize short review writes in the current SQLite server process.
// IMMEDIATE also acquires the SQLite write lock before reading the review.
let tail: Promise<unknown> = Promise.resolve();
// ESLint core no-unused-vars incorrectly flags the parameter name in a TS callback type.
// eslint-disable-next-line no-unused-vars
export function documentReviewTransaction<T>(work: (transaction: Transaction) => Promise<T>): Promise<T> {
  const result = tail.then(() => sequelize.transaction({ type: Transaction.TYPES.IMMEDIATE }, work));
  tail = result.catch(() => undefined);
  return result;
}
