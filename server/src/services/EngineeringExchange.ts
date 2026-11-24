import { QueryTypes, type Sequelize } from 'sequelize';
import type {
  ExchangeFileInput, ExchangeOptions, ExchangeOptionsInput, ExchangePreview, ExchangePreviewInput,
  ExchangeProject, ExchangeRevision, ExchangeSettings,
} from '../contracts/engineeringExchange';
import { ApiError } from '../errors/ApiError';
import { engineeringExchangeFile } from './EngineeringExchangeFiles';
import { planEngineeringExchange } from './EngineeringExchangePlan';
import { readExchangeIo, type EngineeringExchangeIo } from './EngineeringExchangeSource';
import type { ProjectRevisions } from './ProjectRevisions';

type Source = { project: ExchangeProject; revision: ExchangeRevision | null; io: EngineeringExchangeIo };
export class EngineeringExchange {
  constructor(private readonly database: Sequelize, private readonly revisions: ProjectRevisions) {}

  private async source(projectId: number, revisionId?: string): Promise<Source> {
    if (revisionId) {
      const data = await this.revisions.snapshot(projectId, revisionId);
      if (!data.engineeringIo) {
        throw new ApiError(409, 'EXCHANGE_REVISION_WITHOUT_IO', 'В выпуске не сохранены назначения и адреса I/O');
      }
      const { id, number, name, snapshotSha256 } = await this.revisions.detail(projectId, revisionId);
      return { project: data.project, revision: { id, number, name, snapshotSha256 }, io: data.engineeringIo };
    }
    return this.database.transaction(async transaction => {
      const [project] = await this.database.query<ExchangeProject>('SELECT id,code,name FROM projects WHERE id=:projectId', {
        replacements: { projectId }, type: QueryTypes.SELECT, transaction,
      });
      if (!project) throw new ApiError(404, 'PROJECT_NOT_FOUND', 'Проект не найден');
      return { project, revision: null, io: await readExchangeIo(this.database, projectId, transaction) };
    });
  }

  async options(projectId: number, { revisionId, limit, offset }: ExchangeOptionsInput): Promise<ExchangeOptions> {
    const { project, revision, io } = await this.source(projectId, revisionId);
    return { project, revision, projectUnassigned: io.projectUnassigned,
      items: io.controllers.slice(offset, offset + limit), total: io.controllers.length, limit, offset };
  }

  private async plan(projectId: number, settings: ExchangeSettings) {
    const source = await this.source(projectId, settings.revisionId);
    const controller = source.io.controllers.find(row => row.id === settings.controllerId);
    if (!controller) throw new ApiError(404, 'EXCHANGE_CONTROLLER_NOT_FOUND', 'Контроллер не найден в выбранном источнике');
    return planEngineeringExchange(source.project, source.revision, controller, source.io.assignments, settings, source.io.projectUnassigned);
  }

  async preview(projectId: number, { limit, offset, ...settings }: ExchangePreviewInput): Promise<ExchangePreview> {
    const { rows, ...plan } = await this.plan(projectId, settings);
    return { ...plan, total: rows.length, limit, offset, items: rows.slice(offset, offset + limit) };
  }

  async export(projectId: number, { format, fingerprint, allowPartial, ...settings }: ExchangeFileInput) {
    const plan = await this.plan(projectId, settings);
    if (plan.fingerprint !== fingerprint) {
      throw new ApiError(409, 'EXCHANGE_PREVIEW_CHANGED', 'Данные или настройки изменились. Обновите предпросмотр');
    }
    if (!plan.exportable) throw new ApiError(409, 'EXCHANGE_EMPTY', 'Нет назначений с подходящими адресами');
    if (plan.excluded > 0 && !allowPartial) {
      throw new ApiError(409, 'EXCHANGE_PARTIAL_REQUIRED', 'Подтвердите выгрузку строк с подходящими адресами');
    }
    return engineeringExchangeFile(plan, format);
  }
}
