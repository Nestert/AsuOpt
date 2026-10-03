import fs from 'fs';
import path from 'path';
import { Sequelize, QueryTypes } from 'sequelize';

const splitSqlStatements = (sql: string): string[] =>
  sql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n')
    .split(';')
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0);

describe('documents production migration', () => {
  it('creates document tables and indexes on a clean SQLite database', async () => {
    const sequelize = new Sequelize({
      dialect: 'sqlite',
      storage: ':memory:',
      logging: false,
    });

    try {
      const migrationPath = path.resolve(__dirname, '../src/migrations/005_add_documents.sql');
      const migrationSql = fs.readFileSync(migrationPath, 'utf8');

      for (const statement of splitSqlStatements(migrationSql)) {
        await sequelize.query(statement);
      }

      const tables = await sequelize.query<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('documents', 'document_versions', 'document_comparisons')",
        { type: QueryTypes.SELECT }
      );
      const indexes = await sequelize.query<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type='index' AND name IN ('idx_documents_project_id', 'idx_document_versions_document_id', 'idx_document_comparisons_document_id')",
        { type: QueryTypes.SELECT }
      );

      expect(tables.map((row) => row.name).sort()).toEqual([
        'document_comparisons',
        'document_versions',
        'documents',
      ]);
      expect(indexes.map((row) => row.name).sort()).toEqual([
        'idx_document_comparisons_document_id',
        'idx_document_versions_document_id',
        'idx_documents_project_id',
      ]);
    } finally {
      await sequelize.close();
    }
  });
});
