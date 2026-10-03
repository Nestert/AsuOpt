import { QueryTypes } from 'sequelize';
import { extendSqliteTable } from './sqliteTable';
import { MigrationBlockedError, MigrationContext, VersionedMigration } from './types';

async function preflight({ database, transaction }: MigrationContext): Promise<void> {
  const checks: Array<[string, string]> = [
    ['DUPLICATE_DESIGNATION', 'SELECT project_id, posDesignation, COUNT(*) AS count FROM device_references GROUP BY project_id, posDesignation HAVING COUNT(*) > 1'],
    ['DUPLICATE_LEGACY_IDENTITY', 'SELECT project_id, deviceDesignation, COUNT(*) AS count FROM devices GROUP BY project_id, deviceDesignation HAVING COUNT(*) > 1'],
    ['UNMAPPED_LEGACY_DEVICE', `SELECT d.id, d.project_id, d.deviceDesignation FROM devices d
      LEFT JOIN device_references r ON r.project_id=d.project_id AND r.posDesignation=d.deviceDesignation WHERE r.id IS NULL`],
    ['INVALID_REFERENCE_PROJECT', 'SELECT r.id, r.project_id FROM device_references r LEFT JOIN projects p ON p.id=r.project_id WHERE p.id IS NULL'],
    ['INVALID_LEGACY_PROJECT', 'SELECT d.id, d.project_id FROM devices d LEFT JOIN projects p ON p.id=d.project_id WHERE p.id IS NULL'],
    ['AMBIGUOUS_CATEGORY', `SELECT r.id FROM device_references r WHERE EXISTS(SELECT 1 FROM kips k WHERE k.deviceReferenceId=r.id)
      AND EXISTS(SELECT 1 FROM zras z WHERE z.deviceReferenceId=r.id)`],
    ['DUPLICATE_KIP_PARAMETERS', 'SELECT deviceReferenceId, COUNT(*) AS count FROM kips GROUP BY deviceReferenceId HAVING COUNT(*) > 1'],
    ['DUPLICATE_ZRA_PARAMETERS', 'SELECT deviceReferenceId, COUNT(*) AS count FROM zras GROUP BY deviceReferenceId HAVING COUNT(*) > 1'],
    ['ORPHAN_KIP_PARAMETERS', 'SELECT k.id, k.deviceReferenceId FROM kips k LEFT JOIN device_references r ON r.id=k.deviceReferenceId WHERE r.id IS NULL'],
    ['ORPHAN_ZRA_PARAMETERS', 'SELECT z.id, z.deviceReferenceId FROM zras z LEFT JOIN device_references r ON r.id=z.deviceReferenceId WHERE r.id IS NULL'],
    ['INVALID_ASSIGNMENT', `SELECT a.id, a.deviceId, a.signalId, a.project_id FROM device_signals a
      LEFT JOIN devices d ON d.id=a.deviceId LEFT JOIN signals s ON s.id=a.signalId
      WHERE d.id IS NULL OR s.id IS NULL OR a.project_id IS NULL OR a.project_id<>d.project_id
        OR a.count<0 OR a.count<>CAST(a.count AS INTEGER)`],
    ['DUPLICATE_ASSIGNMENT', 'SELECT deviceId, signalId, COUNT(*) AS count FROM device_signals GROUP BY deviceId, signalId HAVING COUNT(*) > 1'],
    ['INVALID_ASSIGNED_SIGNAL_TYPE', `SELECT s.id, s.type FROM signals s WHERE s.type NOT IN ('AI','AO','DI','DO')
      AND EXISTS(SELECT 1 FROM device_signals a WHERE a.signalId=s.id)`],
    ['INVALID_PARENT', `SELECT d.id, d.parentId FROM devices d LEFT JOIN devices p ON p.id=d.parentId
      WHERE d.parentId IS NOT NULL AND (p.id IS NULL OR p.project_id<>d.project_id)`],
  ];
  const issues: Array<{ code: string; rows: unknown[] }> = [];
  for (const [code, sql] of checks) {
    const rows = await database.query(sql, { type: QueryTypes.SELECT, transaction });
    if (rows.length) issues.push({ code, rows });
  }
  const foreignKeys = await database.query('PRAGMA foreign_key_check', { type: QueryTypes.SELECT, transaction });
  if (foreignKeys.length) issues.push({ code: 'EXISTING_FOREIGN_KEY_VIOLATIONS', rows: foreignKeys });
  if (issues.length) throw new MigrationBlockedError(issues);
}

export const canonicalDeviceIdentity: VersionedMigration = {
  version: 6,
  name: 'canonical-device-identity',
  revision: 'canonical-device-identity-v1',
  async up(context) {
    await preflight(context);
    const { database, transaction } = context;
    const query = (sql: string) => database.query(sql, { transaction });
    await extendSqliteTable(context, 'device_references', [
      "dataCategory TEXT NOT NULL DEFAULT 'unknown' CHECK (dataCategory IN ('kip','zra','unknown'))",
      'equipmentCode TEXT', 'lineNumber TEXT', 'cabinetName TEXT',
      'parentDeviceReferenceId INTEGER REFERENCES device_references(id)',
      'FOREIGN KEY (project_id) REFERENCES projects(id)',
    ], true);
    await query('CREATE UNIQUE INDEX IF NOT EXISTS idx_device_references_proj_pos ON device_references(project_id, posDesignation)');
    await query('CREATE UNIQUE INDEX idx_device_references_id_project ON device_references(id, project_id)');
    await query(`CREATE TABLE device_identity_map (
      legacyDeviceId INTEGER PRIMARY KEY REFERENCES devices(id),
      deviceReferenceId INTEGER NOT NULL UNIQUE REFERENCES device_references(id)
    )`);
    await query(`INSERT INTO device_identity_map SELECT d.id, r.id FROM devices d
      JOIN device_references r ON r.project_id=d.project_id AND r.posDesignation=d.deviceDesignation`);
    await query(`UPDATE device_references SET
      dataCategory=CASE WHEN EXISTS(SELECT 1 FROM kips k WHERE k.deviceReferenceId=device_references.id) THEN 'kip'
        WHEN EXISTS(SELECT 1 FROM zras z WHERE z.deviceReferenceId=device_references.id) THEN 'zra' ELSE 'unknown' END,
      equipmentCode=(SELECT d.equipmentCode FROM devices d JOIN device_identity_map m ON m.legacyDeviceId=d.id WHERE m.deviceReferenceId=device_references.id),
      lineNumber=(SELECT d.lineNumber FROM devices d JOIN device_identity_map m ON m.legacyDeviceId=d.id WHERE m.deviceReferenceId=device_references.id),
      cabinetName=(SELECT d.cabinetName FROM devices d JOIN device_identity_map m ON m.legacyDeviceId=d.id WHERE m.deviceReferenceId=device_references.id),
      parentDeviceReferenceId=(SELECT parent.deviceReferenceId FROM devices d
        JOIN device_identity_map m ON m.legacyDeviceId=d.id JOIN device_identity_map parent ON parent.legacyDeviceId=d.parentId
        WHERE m.deviceReferenceId=device_references.id)`);
    // Preserve the legacy column and FK for the transition. Explicit canonical FK
    // removes all reliance on matching IDs for v2 readers. No old rows are lost.
    // Nullable during copy, populated before commit and enforced by triggers below.
    await extendSqliteTable(context, 'device_signals', [
      'deviceReferenceId INTEGER REFERENCES device_references(id) ON DELETE CASCADE',
      'FOREIGN KEY (deviceReferenceId, project_id) REFERENCES device_references(id, project_id)',
    ]);
    await query(`UPDATE device_signals SET deviceReferenceId=(SELECT deviceReferenceId FROM device_identity_map WHERE legacyDeviceId=device_signals.deviceId)`);
    await query('CREATE UNIQUE INDEX idx_device_signals_reference_signal ON device_signals(deviceReferenceId, signalId)');
    await query('CREATE INDEX idx_device_signals_project_reference ON device_signals(project_id, deviceReferenceId)');
    for (const event of ['INSERT', 'UPDATE']) {
      await query(`CREATE TRIGGER canonical_assignment_required_${event.toLowerCase()} BEFORE ${event} ON device_signals
        WHEN NEW.deviceReferenceId IS NULL OR NEW.project_id IS NULL
        BEGIN SELECT RAISE(ABORT, 'canonical device reference and project are required'); END`);
    }
    // No systemCode inference: synthetic legacy values like device types remain
    // exclusively in the untouched devices table until the write-adapter cutover.
  },
};
