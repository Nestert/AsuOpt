import { QueryTypes } from 'sequelize';
import { projectFixture } from './projects';
import { kipShape, zraShape, signalDefinitionShape } from '../../src/contracts/devices';
import { migrations, runVersionedMigrations } from '../../src/migrations/runner';

export async function engineeringFixture(file: string, throughVersion = migrations.at(-1)!.version, autoIncrement = true) {
  const database = await projectFixture(file, autoIncrement);
  for (const [table, shape] of Object.entries({ kips: kipShape, zras: zraShape, signals: signalDefinitionShape })) {
    const columns = new Set((await database.query<{ name: string }>(`PRAGMA table_info(${table})`, { type: QueryTypes.SELECT })).map(row => row.name));
    for (const field of Object.keys(shape)) if (!columns.has(field)) await database.query(`ALTER TABLE ${table} ADD COLUMN ${field} ${['controlPoints', 'fittingsCount'].includes(field) ? 'INTEGER' : 'TEXT'}`);
  }
  await database.query('ALTER TABLE document_versions ADD COLUMN mime_type TEXT');
  for (const column of ["status TEXT DEFAULT 'DONE'",'report_json TEXT','warnings TEXT','created_at TEXT','started_at TEXT','finished_at TEXT']) await database.query(`ALTER TABLE document_comparisons ADD COLUMN ${column}`);
  await runVersionedMigrations(database, migrations.filter(migration => migration.version <= throughVersion));
  return database;
}
