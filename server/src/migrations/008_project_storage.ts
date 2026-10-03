import { QueryTypes } from 'sequelize';
import { extendSqliteTable } from './sqliteTable';
import { MigrationBlockedError, VersionedMigration } from './types';

export const projectStorage: VersionedMigration = {
  version: 8, name: 'project-storage', revision: 'project-storage-v1',
  async up(context) {
    const { database, transaction } = context;
    const tables = await database.query<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table'", { type: QueryTypes.SELECT, transaction });
    const names = new Set(tables.map((row) => row.name));
    // Do not discard records to make a uniqueness rule fit the old database.
    if (names.has('device_type_signals')) {
      const duplicates = await database.query('SELECT project_id,device_type,COUNT(*) AS total FROM device_type_signals GROUP BY project_id,device_type HAVING COUNT(*)>1', { type: QueryTypes.SELECT, transaction });
      if (duplicates.length) throw new MigrationBlockedError([{ code: 'DUPLICATE_PROJECT_DEVICE_TYPE', rows: duplicates }]);
      await extendSqliteTable(context, 'device_type_signals', [], true, (definition) => definition, 'device_type');
      await database.query('CREATE UNIQUE INDEX idx_device_type_signals_project_type ON device_type_signals(project_id,device_type)', { transaction });
    }
    if (names.has('document_versions')) {
      const columns = await database.query<{ name: string }>('PRAGMA table_info(document_versions)', { type: QueryTypes.SELECT, transaction });
      if (columns.some((row) => row.name === 'document_id') && columns.some((row) => row.name === 'version_number')) {
        const duplicates = await database.query('SELECT document_id,version_number,COUNT(*) AS total FROM document_versions GROUP BY document_id,version_number HAVING COUNT(*)>1', { type: QueryTypes.SELECT, transaction });
        const invalid = await database.query('SELECT id,document_id,version_number FROM document_versions WHERE document_id IS NULL OR version_number IS NULL OR version_number<1 OR version_number<>CAST(version_number AS INTEGER)', { type: QueryTypes.SELECT, transaction });
        if (duplicates.length || invalid.length) throw new MigrationBlockedError([{ code: 'INVALID_DOCUMENT_VERSION_NUMBERS', rows: [...duplicates, ...invalid] }]);
        await database.query('CREATE UNIQUE INDEX idx_document_versions_document_number ON document_versions(document_id,version_number)', { transaction });
      }
    }
    await database.query(`CREATE TABLE storage_operations (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('project_copy','document_upload','project_delete')),
      state TEXT NOT NULL CHECK(state IN ('staged','committed','discarded')), relative_path TEXT NOT NULL UNIQUE,
      result_project_id INTEGER, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    )`, { transaction });
  },
};
