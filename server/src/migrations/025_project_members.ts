import { QueryTypes } from 'sequelize';
import { MigrationBlockedError, type VersionedMigration } from './types';

export const projectMembers: VersionedMigration = {
  version: 25, name: 'project-members', revision: 'project-members-v1',
  async up({ database, transaction }) {
    await database.query(`CREATE TABLE project_members (
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK (role IN ('owner','editor','reader')),
      PRIMARY KEY (project_id,user_id)
    )`, { transaction });
    await database.query('CREATE INDEX idx_project_members_user ON project_members(user_id,project_id)', { transaction });
    await database.query(`WITH ownership AS (
      SELECT p.id AS project_id, COALESCE(
        (SELECT u.id FROM users u WHERE u.id=p.created_by AND u.is_active=1 AND u.role IN ('admin','user')),
        (SELECT u.id FROM users u WHERE u.is_active=1 AND u.role='admin' ORDER BY u.id LIMIT 1)
      ) AS user_id FROM projects p
    )
    INSERT INTO project_members(project_id,user_id,role)
    SELECT project_id,user_id,'owner' FROM ownership WHERE user_id IS NOT NULL`, { transaction });
    const missing = await database.query(`SELECT p.id FROM projects p WHERE NOT EXISTS (
      SELECT 1 FROM project_members m WHERE m.project_id=p.id
    ) ORDER BY p.id`, { type: QueryTypes.SELECT, transaction });
    if (missing.length) throw new MigrationBlockedError([{ code: 'PROJECT_OWNER_REQUIRED', rows: missing }]);
  },
};
