import { randomUUID } from 'crypto';
import { QueryTypes, Sequelize, Transaction } from 'sequelize';
import type { RelatedRevisionProject } from '../contracts/revisions';
import { ApiError } from '../errors/ApiError';

import { visibleProject } from './ProjectAccess';

type OriginRow = { device_id: number; origin_id: string };

export class ProjectCopyOrigins {
  constructor(private readonly database: Sequelize) {}

  private select<T extends object>(sql: string, replacements: Record<string, unknown>, transaction?: Transaction) {
    return this.database.query<T>(sql, { type: QueryTypes.SELECT, replacements, transaction });
  }

  private write(sql: string, replacements: Record<string, unknown>, transaction: Transaction) {
    return this.database.query(sql, { replacements, transaction });
  }

  private async family(projectId: number, transaction: Transaction) {
    const [row] = await this.select<{ family_id: string }>('SELECT family_id FROM project_origin_groups WHERE project_id=:projectId', { projectId }, transaction);
    return row?.family_id;
  }

  async devices(projectId: number, transaction: Transaction) {
    const rows = await this.select<OriginRow>('SELECT device_id,origin_id FROM project_device_origins WHERE project_id=:projectId', { projectId }, transaction);
    return new Map(rows.map(row => [row.device_id, row.origin_id]));
  }

  async related(projectId: number, accessUserId: number) {
    const rows = await this.select<RelatedRevisionProject>(`SELECT p.id,p.name,p.code FROM project_origin_groups a
      JOIN project_origin_groups b ON b.family_id=a.family_id AND b.project_id<>a.project_id
      JOIN projects p ON p.id=b.project_id WHERE a.project_id=:projectId AND ${visibleProject('p.id')} ORDER BY p.id`, { projectId, accessUserId });
    return rows;
  }

  async confirmFamily(before: number, after: number, transaction: Transaction) {
    const left = await this.family(before, transaction), right = await this.family(after, transaction);
    if (!left || left !== right) throw new ApiError(409, 'REVISION_ORIGIN_UNKNOWN', 'Для этих проектов нет подтверждённого происхождения устройств');
  }

  async record(source: number, target: number, pairs: ReadonlyMap<number, number>, transaction: Transaction) {
    const existing = await this.family(source, transaction), family = existing ?? randomUUID();
    if (!existing) await this.write('INSERT INTO project_origin_groups(project_id,family_id) VALUES(:project,:family)', { project: source, family }, transaction);
    await this.write('INSERT INTO project_origin_groups(project_id,family_id) VALUES(:project,:family)', { project: target, family }, transaction);
    const known = await this.devices(source, transaction);
    const insert = (project: number, device: number, origin: string) =>
      this.write('INSERT INTO project_device_origins(project_id,device_id,origin_id) VALUES(:project,:device,:origin)', { project, device, origin }, transaction);
    for (const [oldId, newId] of pairs) {
      const prior = known.get(oldId), origin = prior ?? randomUUID();
      if (!prior) await insert(source, oldId, origin);
      await insert(target, newId, origin);
    }
  }
}
