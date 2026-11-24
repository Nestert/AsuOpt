import { savedDeviceViews } from './030_saved_device_views';
import { commissioning } from './029_commissioning';
import { controlLoops } from './028_control_loops';
import { engineeringParameters } from './027_engineering_parameters';
import { projectCollaboration } from './026_project_collaboration';
import { projectMembers } from './025_project_members';
import { accountSessions } from './024_account_sessions';
import { estimateVariants } from './023_estimate_variants';
import { projectCopyOrigins } from './022_project_copy_origins';
import { wiringConnections } from './019_wiring_connections';
import { wiringMaintenance } from './020_wiring_maintenance';
import { projectRevisions } from './021_project_revisions';
import { ioPlacement } from './018_io_placement';
import { createHash } from 'crypto';
import { QueryTypes, Sequelize, Transaction } from 'sequelize';
import { canonicalDeviceIdentity } from './006_canonical_device_identity';
import { canonicalDeviceWrites } from './007_canonical_device_writes';
import { projectStorage } from './008_project_storage';
import { backgroundJobs } from './009_background_jobs';
import { documentStorage } from './010_document_storage';
import { deviceImports } from './011_device_imports';
import { maintenanceOperations } from './012_maintenance_operations';
import { engineeringFoundation } from './013_engineering_foundation';
import { signalInstances } from './017_signal_instances';
import { jobCenter } from './016_job_center';
import { importHistory } from './015_import_history';
import { typicalDevices } from './014_typical_devices';
import { VersionedMigration } from './types';

export const migrations: VersionedMigration[] = [canonicalDeviceIdentity, canonicalDeviceWrites, projectStorage, backgroundJobs, documentStorage, deviceImports, maintenanceOperations, engineeringFoundation, typicalDevices, importHistory, jobCenter, signalInstances, ioPlacement, wiringConnections, wiringMaintenance, projectRevisions, projectCopyOrigins, estimateVariants, accountSessions, projectMembers, projectCollaboration, engineeringParameters, controlLoops, commissioning, savedDeviceViews];

/** Dedicated offline connection only. Never run against an app-owned connection. */
export async function runVersionedMigrations(
  database: Sequelize,
  registry: VersionedMigration[] = migrations
): Promise<number[]> {
  await database.authenticate();
  const foreignKeys = await database.query<{ foreign_keys: number }>('PRAGMA foreign_keys', { type: QueryTypes.SELECT });
  // File-backed SQLite transactions use another connection. Disable automatic
  // FK setup for that connection too, before BEGIN; changing PRAGMA inside a
  // transaction would have no effect. This is why this runner is offline-only.
  const options = (database as unknown as { options: { foreignKeys?: boolean } }).options;
  const originalForeignKeysOption = options.foreignKeys;
  options.foreignKeys = false;
  await database.query('PRAGMA foreign_keys = OFF');
  const applied: number[] = [];
  try {
    await database.transaction({ type: Transaction.TYPES.IMMEDIATE }, async (transaction) => {
      await database.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY, name TEXT NOT NULL, checksum TEXT NOT NULL,
        applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`, { transaction });
      const history = await database.query<{ version: number; name: string; checksum: string }>(
        'SELECT version, name, checksum FROM schema_migrations ORDER BY version', { type: QueryTypes.SELECT, transaction }
      );
      const ordered = [...registry].sort((a, b) => a.version - b.version);
      if (new Set(ordered.map((entry) => entry.version)).size !== ordered.length) throw new Error('Duplicate migration version');
      for (const record of history) {
        if (!ordered.some((entry) => entry.version === record.version)) throw new Error(`Unknown applied migration: ${record.version}`);
      }
      for (const migration of ordered) {
        const checksum = createHash('sha256').update(`${migration.version}:${migration.name}:${migration.revision}`).digest('hex');
        const existing = history.find((record) => record.version === migration.version);
        if (existing) {
          if (existing.name !== migration.name || existing.checksum !== checksum) throw new Error(`Migration revision mismatch: ${migration.version}`);
          continue;
        }
        if (history.some((record) => record.version > migration.version)) throw new Error(`Out-of-order migration: ${migration.version}`);
        await migration.up({ database, transaction });
        const violations = await database.query('PRAGMA foreign_key_check', { type: QueryTypes.SELECT, transaction });
        if (violations.length) throw new Error(`Foreign key violations after migration: ${JSON.stringify(violations)}`);
        await database.query('INSERT INTO schema_migrations(version, name, checksum) VALUES (:version, :name, :checksum)', {
          replacements: { version: migration.version, name: migration.name, checksum }, transaction,
        });
        applied.push(migration.version);
      }
    });
    return applied;
  } finally {
    options.foreignKeys = originalForeignKeysOption;
    await database.query(`PRAGMA foreign_keys = ${foreignKeys[0]?.foreign_keys ? 'ON' : 'OFF'}`);
  }
}
