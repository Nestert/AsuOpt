import { createHash } from 'node:crypto';
import { QueryTypes, type Sequelize, type Transaction } from 'sequelize';
import type { CommissioningCase, CommissioningPlanContent, CommissioningReleaseSignal, CommissioningSignalSearch } from '../contracts/commissioning';
import type { ControlLoopContent, ControlLoopReferences } from '../contracts/controlLoops';
import type { SignalInstanceDto } from '../contracts/signalInstances';
import type { WiringPointDto } from '../contracts/wiring';
import { ApiError } from '../errors/ApiError';
import { ProjectRevisions } from './ProjectRevisions';
import { WiringReader } from './WiringReader';

function ownedPoint(point: WiringPointDto | null) {
  if (!point) return null;
  const { id, label, kind, ownerLabel } = point;
  const owner = point.kind === 'device' ? point.deviceId : point.kind === 'terminal' ? point.stripId
    : point.kind === 'channel' ? point.channelId : point.cabinetId;
  return { id, label, kind, ownerLabel, owner };
}

function releaseSignal(signal: SignalInstanceDto) {
  const { id, deviceId, signalId, designation, definitionName, ioType, name, purpose, nature, electricalInterface,
    measureUnit, rangeText, rangeMin, rangeMax, plc } = signal;
  return { id, deviceId, signalId, designation, definitionName, ioType, name, purpose, nature, electricalInterface,
    measureUnit, rangeText, rangeMin, rangeMax, plc };
}

export class CommissioningBasis {
  private readonly releases: ProjectRevisions;
  private readonly wiring: WiringReader;
  constructor(private readonly database: Sequelize, storageRoot: string) {
    this.releases = new ProjectRevisions(database, storageRoot);
    this.wiring = new WiringReader(database);
  }

  async listSignals(projectId: number, releaseId: string, page: CommissioningSignalSearch, transaction: Transaction) {
    const release = await this.releases.snapshot(projectId, releaseId, transaction);
    const normalized = (value: string) => value.normalize('NFC').toLowerCase();
    const query = normalized(page.q);
    const matches = (release.signalInstances ?? []).filter(signal =>
      !query || [signal.designation, signal.name, signal.definitionName, signal.id].some(value => value && normalized(value).includes(query)));
    const items: CommissioningReleaseSignal[] = matches.slice(page.offset, page.offset + page.limit).map(
      ({ id, designation, name, definitionName, ioType }) => ({ id, designation, name, definitionName, ioType }));
    return { items, total: matches.length, limit: page.limit, offset: page.offset };
  }

  private async circuit(projectId: number, id: string, transaction: Transaction) {
    const { label, kind, connectionIds, instanceIds } = await this.wiring.dto(projectId, 'circuit', id, transaction);
    const connections = await Promise.all(connectionIds.map(async connectionId => {
      const connection = await this.wiring.dto(projectId, 'connection', connectionId, transaction);
      return {
        id: connection.id, kind: connection.kind, from: ownedPoint(connection.from), to: ownedPoint(connection.to),
        identity: connection.kind === 'core' ? { coreId: connection.coreId, cableLabel: connection.cableLabel, coreLabel: connection.coreLabel }
          : { label: connection.label, article: connection.article, sectionMm2: connection.sectionMm2 },
      };
    }));
    return { id, label, kind, connections, signals: instanceIds };
  }

  private async requirement(projectId: number, selected: NonNullable<CommissioningCase['requirement']>, transaction: Transaction) {
    const { loopId, version, ruleId } = selected;
    const [row] = await this.database.query<{ code: string; content_json: string; references_json: string }>(`
      SELECT l.code,v.content_json,v.references_json FROM control_loop_versions v
      JOIN control_loops l ON l.id=v.loop_id AND l.project_id=v.project_id
      WHERE v.project_id=:projectId AND v.loop_id=:loopId AND v.version=:version`, {
      replacements: { projectId, loopId, version }, type: QueryTypes.SELECT, transaction,
    });
    const content = row && JSON.parse(row.content_json) as ControlLoopContent;
    const rule = content?.rules.find(entry => entry.id === ruleId);
    if (!row || !rule) throw new ApiError(404, 'COMMISSIONING_REQUIREMENT_NOT_FOUND', 'Требование контура не найдено в версии проекта');
    const ids = new Set([rule.condition.signalId]);
    if (rule.action && rule.action.kind !== 'notify') ids.add(rule.action.signalId);
    const references = JSON.parse(row.references_json) as ControlLoopReferences;
    return { loopId, version, code: row.code, rule, source: content.source,
      ranges: references.signals.filter(reference => ids.has(reference.id)).map(({ id, range }) => ({ id, range })) };
  }

  async read(projectId: number, content: CommissioningPlanContent, transaction: Transaction) {
    const release = await this.releases.snapshot(projectId, content.releaseId, transaction);
    const signals = new Map((release.signalInstances ?? []).map(signal => [signal.id, signal]));
    const circuits = new Map<string, Awaited<ReturnType<CommissioningBasis['circuit']>>>();
    const result: Array<{snapshot: CommissioningBasisCase; fingerprint: string}> = [];
    for (const item of content.cases) {
      const signal = item.signalId ? signals.get(item.signalId) : undefined;
      if (item.signalId && !signal) throw new ApiError(404, 'COMMISSIONING_SIGNAL_NOT_IN_RELEASE', 'Сигнал отсутствует в зафиксированном выпуске');
      let circuit = item.circuitId ? circuits.get(item.circuitId) : undefined;
      if (item.circuitId && !circuit) {
        circuit = await this.circuit(projectId, item.circuitId, transaction);
        circuits.set(item.circuitId, circuit);
      }
      if (signal && circuit && !circuit.signals.includes(signal.id)) {
        throw new ApiError(400, 'COMMISSIONING_CIRCUIT_SIGNAL_MISMATCH', 'Выбранная цепь не относится к сигналу');
      }
      const requirement = item.requirement ? await this.requirement(projectId, item.requirement, transaction) : null;
      const snapshot = { item, signal: signal ? releaseSignal(signal) : null, circuit: circuit ?? null, requirement };
      const engineering = { expected: item.expected, signal: snapshot.signal, circuit: snapshot.circuit,
        requirement: requirement && { loopId: requirement.loopId, rule: requirement.rule, source: requirement.source, ranges: requirement.ranges } };
      result.push({ snapshot, fingerprint: createHash('sha256').update(JSON.stringify(engineering)).digest('hex') });
    }
    return result;
  }
}

export type CommissioningBasisCase = {
  item: CommissioningCase;
  signal: ReturnType<typeof releaseSignal> | null;
  circuit: Awaited<ReturnType<CommissioningBasis['circuit']>> | null;
  requirement: Awaited<ReturnType<CommissioningBasis['requirement']>> | null;
};
