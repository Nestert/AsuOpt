import { Transaction, type Sequelize } from 'sequelize';
import type { Page } from '../contracts/devices';
import type { ProjectRole } from '../contracts/projectAccess';
import {
  savedDeviceConfigurationSchema, type CreateSavedDeviceView, type RenameSavedDeviceView,
  type SavedDeviceView, type SavedDeviceViewPage, type SavedDeviceViewScope,
} from '../contracts/savedDeviceViews';
import { ApiError } from '../errors/ApiError';
import { EngineeringOperations } from './EngineeringOperations';
import { ProjectAccess } from './ProjectAccess';

type ViewRow = {
  id: string; name: string; scope: SavedDeviceViewScope; owner_id: number;
  configuration_json: string; version: number; updated_at: string;
};
type Access = { role: ProjectRole; status: string };
const visible = "project_id=:projectId AND (scope='shared' OR owner_id=:actorId)";
const selectFields = 'id,name,scope,owner_id,configuration_json,version,updated_at';
const nameKey = (name: string) => name.toLocaleLowerCase('ru-RU').normalize();
const immediate = { type: Transaction.TYPES.IMMEDIATE };

export class SavedDeviceViews {
  private readonly data: EngineeringOperations;
  private readonly access: ProjectAccess;

  constructor(private readonly database: Sequelize) {
    this.data = new EngineeringOperations(database);
    this.access = new ProjectAccess(database);
  }

  private canManage(view: ViewRow, actorId: number, access: Access) {
    if (access.status === 'archived') return false;
    if (view.scope === 'personal') return view.owner_id === actorId;
    return access.role === 'owner' || (access.role === 'editor' && view.owner_id === actorId);
  }

  private dto(view: ViewRow, actorId: number, access: Access): SavedDeviceView {
    return { id: view.id, name: view.name, scope: view.scope, version: view.version, updatedAt: view.updated_at,
      configuration: savedDeviceConfigurationSchema.parse(JSON.parse(view.configuration_json)),
      canManage: this.canManage(view, actorId, access) };
  }

  private async writable(projectId: number, actorId: number, transaction: Transaction) {
    const access = await this.access.require(projectId, actorId, 'read', transaction);
    if (access.status === 'archived') throw new ApiError(409, 'PROJECT_ARCHIVED', 'Архивный проект доступен только для чтения');
    return access;
  }

  private async availableName(projectId: number, actorId: number, scope: SavedDeviceViewScope, name: string, id: string, transaction: Transaction) {
    const owner = scope === 'personal' ? ' AND owner_id=:actorId' : '';
    const [other] = await this.data.select<{ id: string }>(`SELECT id FROM saved_device_views
      WHERE project_id=:projectId AND scope=:scope AND name_key=:nameKey AND id<>:id${owner}`,
    { projectId, actorId, scope, nameKey: nameKey(name), id }, transaction);
    if (other) throw new ApiError(409, 'DEVICE_VIEW_NAME_EXISTS', 'Представление с таким названием уже есть', undefined,
      { name: ['Введите другое название'] });
  }

  private async current(projectId: number, actorId: number, id: string, transaction: Transaction) {
    const [view] = await this.data.select<ViewRow>(`SELECT ${selectFields} FROM saved_device_views WHERE ${visible} AND id=:id`,
      { projectId, actorId, id }, transaction);
    if (!view) throw new ApiError(404, 'DEVICE_VIEW_NOT_FOUND', 'Представление не найдено');
    return view;
  }

  async list(projectId: number, actorId: number, page: SavedDeviceViewPage): Promise<Page<SavedDeviceView>> {
    const { limit, offset, scope } = page;
    return this.database.transaction(async transaction => {
      const access = await this.access.require(projectId, actorId, 'read', transaction);
      const where = visible + (scope ? ' AND scope=:scope' : '');
      const values = { projectId, actorId, scope: scope ?? null, limit, offset };
      const [{ total }] = await this.data.select<{ total: number }>(`SELECT count(*) AS total FROM saved_device_views WHERE ${where}`,
        values, transaction);
      const views = await this.data.select<ViewRow>(`SELECT ${selectFields} FROM saved_device_views WHERE ${where}
        ORDER BY scope,name_key,id LIMIT :limit OFFSET :offset`, values, transaction);
      return { items: views.map(view => this.dto(view, actorId, access)), total, limit, offset };
    });
  }

  create(projectId: number, actorId: number, input: CreateSavedDeviceView) {
    const request = { ...input, actorId };
    return this.data.repeatSafe(projectId, 'saved-device-view-create', request, { actorId }, async (transaction, id) => {
      const access = await this.writable(projectId, actorId, transaction);
      if (input.scope === 'shared' && access.role === 'reader') {
        throw new ApiError(403, 'PROJECT_FORBIDDEN', 'Для общего представления нужны права редактора');
      }
      await this.availableName(projectId, actorId, input.scope, input.name, id, transaction);
      const view: ViewRow = { id, name: input.name, scope: input.scope, owner_id: actorId,
        configuration_json: JSON.stringify(input.configuration), version: 1, updated_at: new Date().toISOString() };
      await this.data.execute(`INSERT INTO saved_device_views(project_id,${selectFields},name_key)
        VALUES(:projectId,:id,:name,:scope,:owner_id,:configuration_json,:version,:updated_at,:nameKey)`,
      { ...view, projectId, nameKey: nameKey(input.name) }, transaction);
      return this.dto(view, actorId, access);
    });
  }

  private async forChange(projectId: number, actorId: number, id: string, expectedVersion: number, transaction: Transaction) {
    const access = await this.writable(projectId, actorId, transaction);
    const view = await this.current(projectId, actorId, id, transaction);
    if (!this.canManage(view, actorId, access)) throw new ApiError(403, 'PROJECT_FORBIDDEN', 'Недостаточно прав для изменения представления');
    if (view.version !== expectedVersion) throw new ApiError(409, 'DEVICE_VIEW_CHANGED', 'Представление изменилось. Обновите список');
    return { view, access };
  }

  rename(projectId: number, actorId: number, id: string, input: RenameSavedDeviceView) {
    return this.database.transaction(immediate, async transaction => {
      const { view, access } = await this.forChange(projectId, actorId, id, input.expectedVersion, transaction);
      if (input.name === view.name) return this.dto(view, actorId, access);
      await this.availableName(projectId, view.owner_id, view.scope, input.name, id, transaction);
      const updated = { ...view, name: input.name, version: view.version + 1, updated_at: new Date().toISOString() };
      await this.data.execute(`UPDATE saved_device_views SET name=:name,name_key=:nameKey,version=:version,updated_at=:updated_at
        WHERE project_id=:projectId AND id=:id`, { ...updated, projectId, nameKey: nameKey(updated.name) }, transaction);
      return this.dto(updated, actorId, access);
    });
  }

  async remove(projectId: number, actorId: number, id: string, expectedVersion: number) {
    await this.database.transaction(immediate, async transaction => {
      await this.forChange(projectId, actorId, id, expectedVersion, transaction);
      await this.data.execute('DELETE FROM saved_device_views WHERE project_id=:projectId AND id=:id', { projectId, id }, transaction);
    });
  }
}
