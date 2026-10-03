import { Sequelize, Transaction } from 'sequelize';

export interface MigrationContext {
  database: Sequelize;
  transaction: Transaction;
}

export interface VersionedMigration {
  version: number;
  name: string;
  // Stable revision, identical in compiled JS and TS. Change when released schema changes.
  revision: string;
  up(context: MigrationContext): Promise<void>;
}

export class MigrationBlockedError extends Error {
  constructor(public readonly issues: Array<{ code: string; rows: unknown[] }>) {
    super('Миграция остановлена: неоднозначные или несогласованные исходные данные');
    this.name = 'MigrationBlockedError';
  }
}
