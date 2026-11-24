import type { VersionedMigration } from './types';

export const savedDeviceViews: VersionedMigration = {
  version: 30, name: 'saved-device-views', revision: 'saved-device-views-v1',
  async up({ database, transaction }) {
    await database.query(`CREATE TABLE saved_device_views (
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      id TEXT NOT NULL,
      owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      scope TEXT NOT NULL CHECK (scope IN ('personal','shared')),
      name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
      name_key TEXT NOT NULL,
      configuration_json TEXT NOT NULL CHECK (json_valid(configuration_json)),
      version INTEGER NOT NULL CHECK (version > 0),
      updated_at TEXT NOT NULL,
      PRIMARY KEY (project_id,id)
    )`, { transaction });
    await database.query(`CREATE UNIQUE INDEX idx_device_views_personal_name
      ON saved_device_views(project_id,owner_id,name_key) WHERE scope='personal'`, { transaction });
    await database.query(`CREATE UNIQUE INDEX idx_device_views_shared_name
      ON saved_device_views(project_id,name_key) WHERE scope='shared'`, { transaction });
  },
};
