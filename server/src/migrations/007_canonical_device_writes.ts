import { extendSqliteTable } from './sqliteTable';
import { VersionedMigration } from './types';

export const canonicalDeviceWrites: VersionedMigration = {
  version: 7,
  name: 'canonical-device-writes',
  revision: 'canonical-device-writes-v1',
  async up(context) {
    const { database, transaction } = context;
    await extendSqliteTable(context, 'device_signals', [
      "source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','automatic'))",
      'CHECK (count >= 0 AND count = CAST(count AS INTEGER))',
    ], false, (definition) => {
      if (/^(?:[`"]|\[)?deviceId[`"\]]?\s/i.test(definition)) return definition.replace(/\s+NOT\s+NULL/i, '');
      if (/^(?:[`"]|\[)?deviceReferenceId[`"\]]?\s/i.test(definition)) return definition.replace(/\bINTEGER\b/i, 'INTEGER NOT NULL');
      return definition;
    });
    await database.query('CREATE UNIQUE INDEX idx_kips_device_reference ON kips(deviceReferenceId)', { transaction });
    await database.query('CREATE UNIQUE INDEX idx_zras_device_reference ON zras(deviceReferenceId)', { transaction });
    await database.query(`CREATE TABLE device_signal_overrides (
      deviceReferenceId INTEGER NOT NULL REFERENCES device_references(id) ON DELETE CASCADE,
      signalId INTEGER NOT NULL REFERENCES signals(id) ON DELETE CASCADE,
      PRIMARY KEY(deviceReferenceId,signalId)
    )`, { transaction });
    await database.query(`CREATE TRIGGER legacy_device_insert_disabled BEFORE INSERT ON devices
      BEGIN SELECT RAISE(ABORT, 'Device is retired; create DeviceReference instead'); END`, { transaction });
  },
};
