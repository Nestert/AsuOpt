import { QueryTypes, Sequelize, Transaction } from 'sequelize';
import { ApiError } from '../errors/ApiError';

export async function ensureProjectCodeAvailable(database: Sequelize, code: string, transaction: Transaction, exceptId = -1): Promise<void> {
  // SQLite UPPER handles ASCII only; legacy codes can contain Cyrillic.
  const rows = await database.query<{ id: number; code: string | null }>('SELECT id,code FROM projects WHERE id!=:id', { replacements: { id: exceptId }, type: QueryTypes.SELECT, transaction });
  if (rows.some((row) => row.code?.trim().toUpperCase() === code)) throw new ApiError(409, 'PROJECT_CODE_DUPLICATE', 'Код проекта уже используется', undefined, { code: ['Код должен быть уникальным'] });
}
