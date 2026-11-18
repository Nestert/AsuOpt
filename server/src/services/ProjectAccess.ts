import { QueryTypes, type Sequelize, Transaction } from 'sequelize';
import { z } from 'zod';
import { ApiError } from '../errors/ApiError';
import { projectMemberPageSchema, projectRoleSchema, type ProjectMember, type ProjectRole } from '../contracts/projectAccess';
import type { Page } from '../contracts/devices';

export type ProjectPermission = 'read' | 'edit' | 'owner';
type AccessRow = { role: ProjectRole; status: string };
type MemberRow = { userId: number; username: string; role: ProjectRole; isActive: number };
const memberDto = (row: MemberRow): ProjectMember => ({ ...row, isActive: row.isActive === 1 });
const memberSelect = `SELECT m.user_id AS userId, u.username, m.role, u.is_active AS isActive
  FROM project_members m JOIN users u ON u.id=m.user_id WHERE m.project_id=:projectId`;
export const visibleProject = (projectExpression: string) =>
  `EXISTS (SELECT 1 FROM project_members m JOIN users u ON u.id=m.user_id
    WHERE m.project_id=${projectExpression} AND m.user_id=:accessUserId AND u.is_active=1 AND u.role IN ('admin','user'))`;

const immediate = { type: Transaction.TYPES.IMMEDIATE };

export class ProjectAccess {
  constructor(private readonly database: Sequelize) {}

  async require(projectId: number, userId: number | undefined, permission: ProjectPermission, transaction?: Transaction) {
    if (!userId) throw new ApiError(401, 'UNAUTHORIZED', 'Требуется авторизация');
    let rows: AccessRow[];
    try {
      rows = await this.database.query<AccessRow>(`SELECT m.role,p.status FROM project_members m
        JOIN projects p ON p.id=m.project_id JOIN users u ON u.id=m.user_id
        WHERE m.project_id=:projectId AND m.user_id=:userId AND u.is_active=1 AND u.role IN ('admin','user')`,
      { replacements: { projectId, userId }, type: QueryTypes.SELECT, transaction });
    } catch (error) {
      if (error instanceof Error && /no such table: project_members\b/.test(error.message)) {
        throw new ApiError(503, 'MIGRATION_REQUIRED', 'Для доступа к проектам требуется миграция 025');
      }
      throw error;
    }
    const row = rows[0];
    if (!row || !projectRoleSchema.safeParse(row.role).success) throw new ApiError(404, 'PROJECT_NOT_FOUND', 'Проект не найден');
    if ((permission === 'edit' && row.role === 'reader') || (permission === 'owner' && row.role !== 'owner')) {
      throw new ApiError(403, 'PROJECT_FORBIDDEN', 'Недостаточно прав в проекте');
    }
    return row;
  }

  async preserveOwnersOnDeactivation(userId: number, administratorId: number, transaction: Transaction) {
    await this.database.query(`INSERT INTO project_members(project_id,user_id,role)
      SELECT owner.project_id,:administratorId,'owner'
      FROM project_members owner WHERE owner.user_id=:userId AND owner.role='owner'
        AND NOT EXISTS (SELECT 1 FROM project_members m JOIN users u ON u.id=m.user_id
          WHERE m.project_id=owner.project_id AND m.user_id<>:userId
            AND m.role='owner' AND u.is_active=1 AND u.role IN ('admin','user'))
      ON CONFLICT(project_id,user_id) DO UPDATE SET role='owner'`,
    { replacements: { userId, administratorId }, transaction });
  }

  async grantOwner(projectId: number, userId: number, transaction: Transaction) {
    await this.database.query(`INSERT INTO project_members(project_id,user_id,role)
      SELECT :projectId,id,'owner' FROM users WHERE id=:userId AND is_active=1 AND role IN ('admin','user')`,
    { replacements: { projectId, userId }, transaction });
    await this.require(projectId, userId, 'owner', transaction);
  }

  async list(projectId: number, actorId: number | undefined, page: z.infer<typeof projectMemberPageSchema>): Promise<Page<ProjectMember>> {
    return this.database.transaction(async transaction => {
      await this.require(projectId, actorId, 'read', transaction);
      const [{ total }] = await this.database.query<{ total: number }>('SELECT COUNT(*) AS total FROM project_members WHERE project_id=:projectId',
        { replacements: { projectId }, type: QueryTypes.SELECT, transaction });
      const rows = await this.database.query<MemberRow>(memberSelect + ' ORDER BY u.username COLLATE NOCASE,u.id LIMIT :limit OFFSET :offset',
        { replacements: { projectId, ...page }, type: QueryTypes.SELECT, transaction });
      return { ...page, total, items: rows.map(memberDto) };
    });
  }

  private async mutable(projectId: number, actorId: number | undefined, transaction: Transaction) {
    const access = await this.require(projectId, actorId, 'owner', transaction);
    if (access.status === 'archived') throw new ApiError(409, 'PROJECT_ARCHIVED', 'Сначала восстановите проект из архива');
  }

  private async member(projectId: number, userId: number, transaction: Transaction) {
    const [row] = await this.database.query<MemberRow>(memberSelect + ' AND m.user_id=:userId',
      { replacements: { projectId, userId }, type: QueryTypes.SELECT, transaction });
    if (!row) throw new ApiError(404, 'PROJECT_MEMBER_NOT_FOUND', 'Участник проекта не найден');
    return row;
  }

  private async keepOwner(projectId: number, current: MemberRow, transaction: Transaction) {
    if (current.role !== 'owner' || !current.isActive) return;
    const other = await this.database.query(`SELECT 1 FROM project_members m JOIN users u ON u.id=m.user_id
      WHERE m.project_id=:projectId AND m.user_id<>:userId AND m.role='owner' AND u.is_active=1 AND u.role IN ('admin','user') LIMIT 1`,
    { replacements: { projectId, userId: current.userId }, type: QueryTypes.SELECT, transaction });
    if (!other.length) throw new ApiError(409, 'PROJECT_OWNER_REQUIRED', 'В проекте должен остаться действующий владелец');
  }

  async invite(projectId: number, actorId: number | undefined, username: string, role: ProjectRole) {
    return this.database.transaction(immediate, async transaction => {
      await this.mutable(projectId, actorId, transaction);
      const [user] = await this.database.query<{ id: number }>(`SELECT id FROM users
        WHERE username=:username AND is_active=1 AND role IN ('admin','user')`,
      { replacements: { username }, type: QueryTypes.SELECT, transaction });
      if (!user) throw new ApiError(404, 'ACCOUNT_NOT_FOUND', 'Действующая учётная запись не найдена');
      const replacements = { projectId, userId: user.id, role };
      const existing = await this.database.query('SELECT 1 FROM project_members WHERE project_id=:projectId AND user_id=:userId',
        { replacements, type: QueryTypes.SELECT, transaction });
      if (existing.length) throw new ApiError(409, 'PROJECT_MEMBER_EXISTS', 'Пользователь уже участвует в проекте');
      await this.database.query('INSERT INTO project_members(project_id,user_id,role) VALUES(:projectId,:userId,:role)', { replacements, transaction });
      return memberDto(await this.member(projectId, user.id, transaction));
    });
  }

  async change(projectId: number, actorId: number | undefined, userId: number, role: ProjectRole) {
    return this.database.transaction(immediate, async transaction => {
      await this.mutable(projectId, actorId, transaction);
      const current = await this.member(projectId, userId, transaction);
      if (current.role === role) return memberDto(current);
      if (!current.isActive && role === 'owner') throw new ApiError(409, 'PROJECT_MEMBER_INACTIVE', 'Назначьте действующего владельца');
      if (role !== 'owner') await this.keepOwner(projectId, current, transaction);
      await this.database.query('UPDATE project_members SET role=:role WHERE project_id=:projectId AND user_id=:userId',
        { replacements: { projectId, userId, role }, transaction });
      return memberDto({ ...current, role });
    });
  }

  async remove(projectId: number, actorId: number | undefined, userId: number) {
    await this.database.transaction(immediate, async transaction => {
      await this.mutable(projectId, actorId, transaction);
      await this.keepOwner(projectId, await this.member(projectId, userId, transaction), transaction);
      await this.database.query('DELETE FROM project_members WHERE project_id=:projectId AND user_id=:userId',
        { replacements: { projectId, userId }, transaction });
    });
  }
}
