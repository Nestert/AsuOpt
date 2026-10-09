import { VersionedMigration } from './types';
import { extendSqliteTable } from './sqliteTable';
export const wiringMaintenance: VersionedMigration = {
  version: 20, name: 'wiring-maintenance', revision: 'wiring-maintenance-v1',
  async up(context) {
    await extendSqliteTable(context, 'maintenance_operations', [], false, definition => /^action\s/i.test(definition)
      ? "action TEXT NOT NULL CHECK(action IN ('project_devices','project_assignments','project_delete','unused_signals','project_wiring'))" : definition);
  },
};
