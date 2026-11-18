import { createHash } from 'node:crypto';
import { QueryTypes, type Sequelize, Transaction } from 'sequelize';
import type { CreateRemark, CreateTask, ListRemarks, ListTasks, ProjectRemark, ProjectTask, UpdateRemark, UpdateTask } from '../contracts/projectCollaboration';
import type { Page } from '../contracts/devices';
import { ApiError } from '../errors/ApiError';
import { ProjectAccess } from './ProjectAccess';

type Bindings = Record<string, string | number | null>;
type EntryRow = { id: string; project_id: number; created_by: number; updated_by: number;
  created_at: string; updated_at: string; creator: string; editor: string };
type TaskRow = EntryRow & { title: string; details: string | null; assignee_id: number; assignee: string; can_edit: number;
  due_date: string; status: ProjectTask['status']; completed_at: string | null };
type RemarkRow = EntryRow & { target_kind: ProjectRemark['targetKind']; target_id: number; target_label: string;
  target_available: number; text: string; status: ProjectRemark['status']; resolved_at: string | null };
type RecordTable = 'project_remarks' | 'project_tasks';

const entryDto = (row: EntryRow) => ({
  id: row.id, projectId: row.project_id, createdAt: row.created_at, updatedAt: row.updated_at,
  createdBy: { id: row.created_by, username: row.creator }, updatedBy: { id: row.updated_by, username: row.editor },
});
const taskDto = (row: TaskRow): ProjectTask => ({
  ...entryDto(row), title: row.title, details: row.details, assignee: { id: row.assignee_id, username: row.assignee, canEdit: row.can_edit === 1 },
  dueDate: row.due_date, status: row.status, completedAt: row.completed_at,
});
const remarkDto = (row: RemarkRow): ProjectRemark => ({
  ...entryDto(row), targetKind: row.target_kind, targetId: row.target_id, targetLabel: row.target_label,
  targetAvailable: row.target_available === 1, text: row.text, status: row.status, resolvedAt: row.resolved_at,
});
const actors = 'JOIN users c ON c.id=e.created_by JOIN users u ON u.id=e.updated_by';
const taskSelect = `SELECT e.*,c.username AS creator,u.username AS editor,a.username AS assignee,
  CASE WHEN a.is_active=1 AND a.role IN ('admin','user') AND m.role IN ('owner','editor') THEN 1 ELSE 0 END AS can_edit
  FROM project_tasks e ${actors} JOIN users a ON a.id=e.assignee_id
  LEFT JOIN project_members m ON m.project_id=e.project_id AND m.user_id=e.assignee_id`;
const remarkSelect = `SELECT e.*,c.username AS creator,u.username AS editor,
  CASE WHEN e.device_id IS NOT NULL OR e.document_id IS NOT NULL THEN 1 ELSE 0 END AS target_available
  FROM project_remarks e ${actors}`;
const fingerprint = (body: object) => createHash('sha256').update(JSON.stringify(body)).digest('hex');
const stampAfter = (old: string) => new Date(Math.max(Date.now(), Date.parse(old) + 1)).toISOString();

export class ProjectCollaboration {
  private readonly access: ProjectAccess;

  constructor(private readonly database: Sequelize) {
    this.access = new ProjectAccess(database);
  }

  private rows<T extends object>(sql: string, replacements: Bindings, transaction: Transaction) {
    return this.database.query<T>(sql, { replacements, transaction, type: QueryTypes.SELECT });
  }

  private write(sql: string, replacements: Bindings, transaction: Transaction) {
    return this.database.query(sql, { replacements, transaction });
  }

  private change<T>(projectId: number, actorId: number, work: (_transaction: Transaction) => Promise<T>) {
    return this.database.transaction({ type: Transaction.TYPES.IMMEDIATE }, async transaction => {
      const { status } = await this.access.require(projectId, actorId, 'edit', transaction);
      if (status === 'archived') throw new ApiError(409, 'PROJECT_ARCHIVED', 'Сначала восстановите проект из архива');
      return work(transaction);
    });
  }

  private async validAssignee(projectId: number, assigneeId: number, transaction: Transaction) {
    const permitted = await this.rows(`SELECT 1 FROM project_members m JOIN users a ON a.id=m.user_id
      WHERE m.project_id=:projectId AND m.user_id=:assigneeId AND m.role IN ('owner','editor')
        AND a.is_active=1 AND a.role IN ('admin','user')`, { projectId, assigneeId }, transaction);
    if (!permitted.length) throw new ApiError(409, 'TASK_ASSIGNEE_UNAVAILABLE', 'Выберите действующего владельца или редактора проекта');
  }

  private async task(projectId: number, id: string, transaction: Transaction) {
    const [row] = await this.rows<TaskRow>(taskSelect + ' WHERE e.project_id=:projectId AND e.id=:id', { projectId, id }, transaction);
    if (!row) throw new ApiError(404, 'TASK_NOT_FOUND', 'Задача не найдена');
    return row;
  }

  private async remark(projectId: number, id: string, transaction: Transaction) {
    const [row] = await this.rows<RemarkRow>(remarkSelect + ' WHERE e.project_id=:projectId AND e.id=:id', { projectId, id }, transaction);
    if (!row) throw new ApiError(404, 'REMARK_NOT_FOUND', 'Замечание не найдено');
    return row;
  }

  private async replay(table: RecordTable, projectId: number, id: string, actorId: number, hash: string, transaction: Transaction) {
    const [row] = await this.rows<{ created_by: number; request_hash: string }>(
      `SELECT created_by,request_hash FROM ${table} WHERE project_id=:projectId AND id=:id`, { projectId, id }, transaction);
    if (!row) return false;
    if (row.created_by !== actorId || row.request_hash !== hash) {
      throw new ApiError(409, 'COLLABORATION_REQUEST_CONFLICT', 'Ключ уже использован для другого запроса');
    }
    return true;
  }

  listTasks(projectId: number, actorId: number, input: ListTasks): Promise<Page<ProjectTask>> {
    return this.database.transaction(async transaction => {
      await this.access.require(projectId, actorId, 'read', transaction);
      const { limit, offset } = input, filters = { projectId, status: input.status ?? null, assigneeId: input.assigneeId ?? null };
      const where = ' WHERE e.project_id=:projectId AND (:status IS NULL OR e.status=:status) AND (:assigneeId IS NULL OR e.assignee_id=:assigneeId)';
      const [{ total }] = await this.rows<{ total: number }>('SELECT COUNT(*) AS total FROM project_tasks e' + where, filters, transaction);
      const items = await this.rows<TaskRow>(taskSelect + where +
        " ORDER BY e.status='done',e.due_date,e.created_at,e.id LIMIT :limit OFFSET :offset", { ...filters, limit, offset }, transaction);
      return { items: items.map(taskDto), total, limit, offset };
    });
  }

  createTask(projectId: number, actorId: number, input: CreateTask) {
    return this.change(projectId, actorId, async transaction => {
      const { requestKey: id, ...fields } = input, hash = fingerprint(fields);
      if (await this.replay('project_tasks', projectId, id, actorId, hash, transaction)) return taskDto(await this.task(projectId, id, transaction));
      await this.validAssignee(projectId, fields.assigneeId, transaction);
      const now = new Date().toISOString();
      await this.write(`INSERT INTO project_tasks(project_id,id,title,details,assignee_id,due_date,status,completed_at,created_by,updated_by,created_at,updated_at,request_hash)
        VALUES(:projectId,:id,:title,:details,:assigneeId,:dueDate,:status,:completedAt,:actorId,:actorId,:now,:now,:hash)`,
      { projectId, id, ...fields, actorId, now, hash, completedAt: fields.status === 'done' ? now : null }, transaction);
      return taskDto(await this.task(projectId, id, transaction));
    });
  }

  updateTask(projectId: number, id: string, actorId: number, input: UpdateTask) {
    return this.change(projectId, actorId, async transaction => {
      const row = await this.task(projectId, id, transaction);
      const { expectedUpdatedAt, ...fields } = input;
      if (row.updated_at !== expectedUpdatedAt) throw new ApiError(409, 'TASK_CHANGED', 'Задача изменилась. Обновите данные');
      if (row.assignee_id !== fields.assigneeId) await this.validAssignee(projectId, fields.assigneeId, transaction);
      const now = stampAfter(row.updated_at);
      const completedAt = fields.status === 'done' ? row.completed_at ?? now : null;
      await this.write(`UPDATE project_tasks SET title=:title,details=:details,assignee_id=:assigneeId,due_date=:dueDate,status=:status,
        completed_at=:completedAt,updated_by=:actorId,updated_at=:now WHERE project_id=:projectId AND id=:id`,
      { projectId, id, ...fields, completedAt, actorId, now }, transaction);
      return taskDto(await this.task(projectId, id, transaction));
    });
  }

  listRemarks(projectId: number, actorId: number, input: ListRemarks): Promise<Page<ProjectRemark>> {
    return this.database.transaction(async transaction => {
      await this.access.require(projectId, actorId, 'read', transaction);
      const { limit, offset } = input, filters = { projectId, status: input.status ?? null, targetKind: input.targetKind ?? null, targetId: input.targetId ?? null };
      const where = ' WHERE e.project_id=:projectId AND (:status IS NULL OR e.status=:status) AND (:targetKind IS NULL OR (e.target_kind=:targetKind AND e.target_id=:targetId))';
      const [{ total }] = await this.rows<{ total: number }>('SELECT COUNT(*) AS total FROM project_remarks e' + where, filters, transaction);
      const items = await this.rows<RemarkRow>(remarkSelect + where + ' ORDER BY e.created_at DESC,e.id LIMIT :limit OFFSET :offset',
        { ...filters, limit, offset }, transaction);
      return { items: items.map(remarkDto), total, limit, offset };
    });
  }

  createRemark(projectId: number, actorId: number, input: CreateRemark) {
    return this.change(projectId, actorId, async transaction => {
      const { requestKey: id, ...fields } = input, hash = fingerprint(fields);
      if (await this.replay('project_remarks', projectId, id, actorId, hash, transaction)) return remarkDto(await this.remark(projectId, id, transaction));
      const { targetKind, targetId } = fields, device = targetKind === 'device';
      const targetSql = device ? 'SELECT posDesignation AS label FROM device_references' : 'SELECT name AS label FROM documents';
      const [target] = await this.rows<{ label: string }>(targetSql + ' WHERE project_id=:projectId AND id=:targetId', { projectId, targetId }, transaction);
      if (!target) throw new ApiError(404, 'REMARK_TARGET_NOT_FOUND', 'Объект замечания не найден в проекте');
      const now = new Date().toISOString();
      await this.write(`INSERT INTO project_remarks(project_id,id,target_kind,target_id,target_label,device_id,document_id,text,status,created_by,updated_by,created_at,updated_at,request_hash)
        VALUES(:projectId,:id,:targetKind,:targetId,:label,:deviceId,:documentId,:text,'open',:actorId,:actorId,:now,:now,:hash)`,
      { projectId, id, ...fields, label: target.label, deviceId: device ? targetId : null, documentId: device ? null : targetId, actorId, now, hash }, transaction);
      return remarkDto(await this.remark(projectId, id, transaction));
    });
  }

  updateRemark(projectId: number, id: string, actorId: number, input: UpdateRemark) {
    return this.change(projectId, actorId, async transaction => {
      const row = await this.remark(projectId, id, transaction);
      if (row.updated_at !== input.expectedUpdatedAt) throw new ApiError(409, 'REMARK_CHANGED', 'Замечание изменилось. Обновите данные');
      if (row.status === input.status) return remarkDto(row);
      const now = stampAfter(row.updated_at);
      await this.write(`UPDATE project_remarks SET status=:status,resolved_at=:resolvedAt,updated_by=:actorId,updated_at=:now
        WHERE project_id=:projectId AND id=:id`,
      { projectId, id, actorId, now, status: input.status, resolvedAt: input.status === 'resolved' ? now : null }, transaction);
      return remarkDto(await this.remark(projectId, id, transaction));
    });
  }
}
