import { readFileSync } from 'fs';
import { join } from 'path';
import { sequelize } from '../config/database';

const splitSqlStatements = (sql: string): string[] =>
  sql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n')
    .split(';')
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0);

async function migrateDocuments(): Promise<void> {
  try {
    console.log('🚀 Начинаем миграцию документов...');
    await sequelize.authenticate();

    const migrationPath = join(__dirname, '../migrations/005_add_documents.sql');
    const migrationSql = readFileSync(migrationPath, 'utf8');
    const statements = splitSqlStatements(migrationSql);

    for (let index = 0; index < statements.length; index += 1) {
      await sequelize.query(statements[index]);
      console.log(`✅ Команда ${index + 1}/${statements.length} выполнена`);
    }

    console.log('🎉 Миграция документов завершена успешно');
  } catch (error) {
    console.error('❌ Ошибка при миграции документов:', error);
    process.exitCode = 1;
  } finally {
    await sequelize.close();
  }
}

migrateDocuments();
