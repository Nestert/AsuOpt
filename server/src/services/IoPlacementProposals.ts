import { WiringChannelImpact, requireWiringConfirmation } from './WiringChannelImpact';
import { randomUUID } from 'crypto';
import { Sequelize, Transaction } from 'sequelize';
import { ApiError } from '../errors/ApiError';
import { ioProposalPreviewSchema, ioProposalApplySchema, type IoProposalInput, type IoProposalApply, type IoProposalPreview, type IoProposalResult } from '../contracts/ioProposal';
import { channelListSchema, controllerReserveSchema, type ChannelDto, type ChannelAssignmentDto } from '../contracts/ioPlacement';
import type { SignalInstanceDto } from '../contracts/signalInstances';
import { IoPlacementDatabase, ioStamp } from './IoPlacementDatabase';
import { IoPlacementChannels } from './IoPlacementChannels';
import { ProjectDeviceWriter } from './ProjectDeviceWriter';
import { engineeringHash } from './EngineeringOperations';
import { signalInstanceProjection } from './signalInstanceSql';
import { ioAssignmentProjection, ioAssignmentJoined, ioAssignmentDto, type IoAssignmentRow } from './ioPlacementSql';
import { matchIoProposal, maxProposalChannels } from './IoProposalMatching';

export class IoPlacementProposals {
  private readonly db: IoPlacementDatabase;
  private readonly channels: IoPlacementChannels;
  private readonly writer: ProjectDeviceWriter;
  private readonly wiring: WiringChannelImpact;
  constructor(database: Sequelize) { this.db = new IoPlacementDatabase(database); this.channels = new IoPlacementChannels(database); this.writer = new ProjectDeviceWriter(database); this.wiring = new WiringChannelImpact(database); }
  private async plan(projectId: number, input: IoProposalInput, transaction: Transaction): Promise<IoProposalPreview> {
    const controller = await this.db.row(projectId, 'controller', input.controllerId, transaction), values = { projectId, ids: input.instanceIds };
    const instances = await this.db.select<SignalInstanceDto>(`SELECT ${signalInstanceProjection} FROM signal_instances i JOIN device_references r ON r.id=i.device_id AND r.project_id=i.project_id JOIN signals s ON s.id=i.signal_id WHERE i.project_id=:projectId AND i.id IN (:ids) ORDER BY i.id`, values, transaction);
    if (instances.length !== input.instanceIds.length) throw new ApiError(404, 'SIGNAL_INSTANCE_NOT_FOUND', 'Выбранный экземпляр не найден в проекте');
    const existing = await this.db.select<IoAssignmentRow>(`SELECT ${ioAssignmentProjection} FROM ${ioAssignmentJoined} WHERE a.project_id=:projectId AND a.instance_id IN (:ids) ORDER BY a.id`, values, transaction), previous = new Map(existing.map(row => { const dto = ioAssignmentDto(row); return [dto.instanceId, dto] as const; }));
    const free: ChannelDto[] = [];
    for (let offset = 0;; offset += 100) {
      const page = await this.channels.list(projectId, channelListSchema.parse({ controllerId: input.controllerId, state: 'free', limit: 100, offset }), transaction);
      if (page.total > maxProposalChannels) throw new ApiError(422, 'IO_PROPOSAL_TOO_LARGE', 'Подбор выбранного контроллера превышает ограничение 2000 свободных каналов');
      free.push(...page.items); if (offset + page.items.length >= page.total) break;
    }
    const required = controller.reserve_json === null ? null : controllerReserveSchema.shape.requiredReserve.parse(JSON.parse(String(controller.reserve_json)));
    const result = matchIoProposal(instances, free, previous, required), proposed = result.rows.filter(row => row.status === 'proposed').length, preserved = result.rows.filter(row => row.status === 'preserved').length, unplaced = result.rows.filter(row => row.status === 'unplaced').length;
    const changing=result.rows.filter(row=>row.proposed!==null),wiringImpact=await this.wiring.snapshot(projectId,changing.map(row=>row.instance.id),changing.map(row=>row.proposed!.channelId),true,transaction);
    const data = { wiringImpact, projectId, controllerId: input.controllerId, controllerName: String(controller.name), ...result, proposed, preserved, unplaced, allowPartial: input.allowPartial,
      allowed: result.reserve.before.canMeetAll !== false && proposed > 0 && (unplaced === 0 || input.allowPartial),
      assumptions: ['Выбранный контроллер задан явно; текстовые поля ПЛК не сопоставляются автоматически.', 'Существующие назначения сохранены; предложение использует только свободные каналы.', 'Адреса не генерируются; выбранные режимы имеют подтверждённую совместимость.', required === null ? 'Требуемый резерв не задан инженером.' : 'Резерв защищён по типам I/O; электрические интерфейсы будущих сигналов неизвестны.', 'Свободные слоты и дополнительные модули не создают ёмкость автоматически.'] };
    return { ...data, previewToken: engineeringHash({ input, controller, free, data }) };
  }
  async preview(projectId: number, input: IoProposalInput) { input = ioProposalPreviewSchema.parse(input); return this.db.read(projectId, transaction => this.plan(projectId, input, transaction)); }
  async apply(projectId: number, input: IoProposalApply, actorId: number): Promise<IoProposalResult> {
    input = ioProposalApplySchema.parse(input); this.db.actor(actorId);
    const operationInput = { ...input, actorId };
    return this.db.handle(() => this.db.repeatSafe(projectId, 'io-proposal', operationInput, { actorId }, async (transaction, operationId) => {
      const plan = await this.plan(projectId, ioProposalPreviewSchema.parse({ controllerId: input.controllerId, instanceIds: input.instanceIds, allowPartial: input.allowPartial }), transaction);
      if (plan.previewToken !== input.previewToken) throw new ApiError(409, 'IO_PREVIEW_STALE', 'Сигналы, свободные каналы или резерв изменились. Повторите проверку');
      if (!plan.allowed) throw new ApiError(409, 'IO_PROPOSAL_BLOCKED', 'Предложение не может быть применено; проверьте причины, резерв и явное разрешение частичного подбора');
      requireWiringConfirmation(plan.wiringImpact,input.wiringConfirmation);
      const rows = plan.rows.filter(row => row.proposed !== null), assignments: ChannelAssignmentDto[] = [];
      for (const deviceId of [...new Set(rows.map(row => row.instance.deviceId))].sort((a, b) => a - b)) {
        await this.writer.writeSignalDetails(projectId, deviceId, transaction, { actorId, operationId, source: 'io-proposal' }, 'ioProposal', async writerStamp => {
          for (const row of rows.filter(row => row.instance.deviceId === deviceId)) {
            const id = randomUUID(), proposal = row.proposed!, stamp = ioStamp();
            await this.db.execute('INSERT INTO io_assignments(id,project_id,instance_id,channel_id,mode_key,controller_id,address,pinned,created_by,created_at,updated_at) VALUES(:id,:projectId,:instanceId,:channelId,:modeKey,:controllerId,NULL,0,:actorId,:stamp,:stamp)', { id, projectId, instanceId: row.instance.id, channelId: proposal.channelId, modeKey: proposal.modeKey, controllerId: input.controllerId, actorId, stamp }, transaction);
            await this.db.execute("UPDATE signal_instances SET updated_at=:stamp,review='unchecked',reviewed_by=NULL,reviewed_at=NULL WHERE project_id=:projectId AND id=:instanceId", { projectId, instanceId: row.instance.id, stamp: writerStamp }, transaction);
            const placed = await this.channels.assignment(projectId, id, transaction); assignments.push(placed);
            await this.db.audit(projectId, 'assignment', id, 'proposal-assign', actorId, null, placed, transaction, operationId);
          }
        });
      }
      return { projectId, controllerId: input.controllerId, operationId, assignments, preserved: plan.preserved, unplaced: plan.unplaced };
    }));
  }
}
