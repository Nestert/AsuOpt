import type { VersionedMigration } from './types';

export const accountSessions: VersionedMigration = {
  version: 24, name: 'account-sessions', revision: 'account-sessions-v1',
  async up({ database, transaction }) {
    await database.query(`CREATE TABLE auth_sessions (
      id TEXT PRIMARY KEY NOT NULL,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL CHECK(typeof(created_at)='integer' AND created_at>0),
      expires_at INTEGER NOT NULL CHECK(typeof(expires_at)='integer' AND expires_at>created_at),
      user_agent TEXT NOT NULL CHECK(length(user_agent)<=255)
    )`, { transaction });
    await database.query('CREATE INDEX idx_auth_sessions_user_created ON auth_sessions(user_id, created_at DESC, id)', { transaction });
    await database.query('CREATE INDEX idx_auth_sessions_expiry ON auth_sessions(expires_at)', { transaction });
    await database.query(`CREATE TABLE account_preferences (
      user_id INTEGER PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      start_section TEXT NOT NULL CHECK(start_section IN ('devices','overview','jobs')),
      device_page_size INTEGER NOT NULL CHECK(device_page_size IN (50,100,200)),
      updated_at TEXT NOT NULL
    )`, { transaction });
  },
};
