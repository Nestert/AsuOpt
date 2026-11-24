import { createHash, randomUUID } from 'node:crypto';
import { QueryTypes, Transaction, type Sequelize } from 'sequelize';
import { normalizedEngineeringRange, previewEngineeringRange, type EngineeringRangePreview, type EngineeringRangeSource } from '../contracts/engineeringQuantities';
import {
  compareEngineeringParameters, previewValveNominals, type ConfirmEngineeringParameter, type EngineeringParameterPreview,
  type EngineeringParameterRevision, type EngineeringParameterState, type EngineeringParameterValue, type EngineeringSubject,
  type SignalRangeReference,
} from '../contracts/engineeringParameters';
import { ApiError } from '../errors/ApiError';
import { ProjectAccess } from './ProjectAccess';

type RevisionRow = {
  id: string; revision: number; source_json: string; source_token: string; value_json: string;
  method: EngineeringParameterRevision['method']; note: string | null; actor_id: number; recorded_at: string; request_hash: string;
};
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const toRevision = (row: RevisionRow): EngineeringParameterRevision => ({
  id: row.id, revision: row.revision, source: JSON.parse(row.source_json), value: JSON.parse(row.value_json),
  method: row.method, note: row.note, actorId: row.actor_id, recordedAt: row.recorded_at,
});
const subjectBindings = (projectId: number, subject: EngineeringSubject) => ({
  projectId, kind: subject.kind, key: String(subject.id),
});
const subjectFilter = 'project_id=:projectId AND subject_kind=:kind AND subject_key=:key';
const noSubject = () => new ApiError(404, 'RANGE_SUBJECT_NOT_FOUND', 'Данные объекта не найдены в проекте');
const signalRangeFields = `COALESCE(NULLIF(i.name,''),r.posDesignation || ' · ' || s.name) AS label,
  i.range_text AS rangeText,i.measure_unit AS unitText,i.range_min AS numericMin,i.range_max AS numericMax`;
const signalRangeTables = `FROM signal_instances i
  JOIN device_references r ON r.id=i.device_id AND r.project_id=i.project_id JOIN signals s ON s.id=i.signal_id`;

function confirmationState(row: Pick<RevisionRow, 'source_token' | 'method'> | undefined, sourceToken: string) {
  return !row ? 'not_confirmed' : row.source_token !== sourceToken ? 'stale' : row.method === 'copied' ? 'needs_review' : 'confirmed';
}

function candidateValue(preview: EngineeringParameterPreview): EngineeringParameterValue | undefined {
  if (preview.kind === 'range') return preview.status === 'candidate' ? { kind: 'range', ...preview.value } : undefined;
  const { dn, pn } = preview;
  if ([dn, pn].some(value => value.status !== 'candidate' && value.status !== 'missing')) return undefined;
  if (dn.status !== 'candidate' && pn.status !== 'candidate') return undefined;
  return { kind: 'nominals', dn: dn.status === 'candidate' ? dn.value : null, pn: pn.status === 'candidate' ? pn.value : null };
}

function decide(preview: EngineeringParameterPreview, decision: ConfirmEngineeringParameter['decision']) {
  if (decision.method === 'candidate') {
    const value = candidateValue(preview);
    if (!value) throw new ApiError(409, 'ENGINEERING_CANDIDATE_UNAVAILABLE', 'Укажите значения вручную и добавьте обоснование');
    return { value, method: 'candidate', note: null } as const;
  }
  if (preview.kind === 'nominals' && decision.method === 'manual_nominals') {
    return { value: { kind: 'nominals', dn: decision.dn, pn: decision.pn }, method: 'manual', note: decision.note } as const;
  }
  if (preview.kind === 'range' && decision.method === 'manual_range') {
    const range = normalizedEngineeringRange(decision.min, decision.max, decision.unit);
    if (range) return { value: { kind: 'range', ...range }, method: 'manual', note: decision.note } as const;
    throw new ApiError(400, 'ENGINEERING_RANGE_INVALID', 'Проверьте границы диапазона и единицу');
  }
  throw new ApiError(400, 'ENGINEERING_DECISION_INVALID', 'Параметры не соответствуют типу объекта');
}

export class ProjectEngineeringParameters {
  private readonly access: ProjectAccess;

  constructor(private readonly database: Sequelize) {
    this.access = new ProjectAccess(database);
  }

  private async loadPreview(projectId: number, subject: EngineeringSubject, transaction: Transaction): Promise<{ label: string; preview: EngineeringParameterPreview }> {
    const options = { replacements: { projectId, id: subject.id }, type: QueryTypes.SELECT, transaction } as const;
    if (subject.kind === 'zra') {
      const [source] = await this.database.query<{ label: string; dnText: string | null; pnText: string | null }>(`
        SELECT r.posDesignation AS label,z.nominalDiameter AS dnText,z.pressureRating AS pnText FROM zras z
        JOIN device_references r ON r.id=z.deviceReferenceId WHERE r.project_id=:projectId AND r.id=:id AND r.dataCategory='zra'`, options);
      if (!source) throw noSubject();
      return { label: source.label, preview: previewValveNominals(source.dnText, source.pnText) };
    }
    const sql = subject.kind === 'kip'
      ? `SELECT r.posDesignation AS label,k.scale AS rangeText,k.measureUnit AS unitText FROM kips k
          JOIN device_references r ON r.id=k.deviceReferenceId WHERE r.project_id=:projectId AND r.id=:id AND r.dataCategory='kip'`
      : `SELECT ${signalRangeFields} ${signalRangeTables} WHERE i.project_id=:projectId AND i.id=:id`;
    const [source] = await this.database.query<EngineeringRangeSource & { label: string }>(sql, options);
    if (!source) throw noSubject();
    return { label: source.label, preview: { kind: 'range', ...previewEngineeringRange(source) } };
  }

  async rangePreview(projectId: number, actorId: number | undefined, subject: EngineeringSubject): Promise<EngineeringRangePreview> {
    return this.database.transaction(async transaction => {
      await this.access.require(projectId, actorId, 'read', transaction);
      const { preview } = await this.loadPreview(projectId, subject, transaction);
      if (preview.kind !== 'range') throw noSubject();
      const { status, source } = preview;
      return status === 'candidate' ? { status, source, value: preview.value } : { status, source };
    });
  }

  private async latest(projectId: number, subject: EngineeringSubject, transaction: Transaction) {
    const [record] = await this.database.query<RevisionRow>(`SELECT * FROM engineering_parameter_revisions
      WHERE ${subjectFilter} ORDER BY revision DESC LIMIT 1`, {
      type: QueryTypes.SELECT, replacements: subjectBindings(projectId, subject), transaction,
    });
    return record;
  }

  private async state(projectId: number, subject: EngineeringSubject, transaction: Transaction): Promise<EngineeringParameterState> {
    const { label, preview } = await this.loadPreview(projectId, subject, transaction);
    const sourceToken = digest(preview);
    const row = await this.latest(projectId, subject, transaction);
    const state = confirmationState(row, sourceToken);
    return { subject, label, sourceToken, preview, state, record: row ? toRevision(row) : null };
  }

  // Used inside an already authorized project transaction.
  async readSignalRanges(projectId: number, ids: readonly string[], transaction: Transaction): Promise<SignalRangeReference[]> {
    if (!ids.length) return [];
    type SignalRow = Omit<SignalRangeReference, 'range'> & EngineeringRangeSource & {
      revisionId: string | null; source_token: string; value_json: string; method: RevisionRow['method'];
    };
    const rows = await this.database.query<SignalRow>(`
      SELECT i.id,i.device_id AS deviceId,i.io_type AS ioType,${signalRangeFields},
        e.id AS revisionId,e.source_token,e.value_json,e.method
      ${signalRangeTables}
      LEFT JOIN engineering_parameter_revisions e ON e.project_id=i.project_id AND e.subject_kind='signal'
        AND e.subject_key=i.id AND e.revision=(SELECT max(latest.revision) FROM engineering_parameter_revisions latest
          WHERE latest.project_id=i.project_id AND latest.subject_kind='signal' AND latest.subject_key=i.id)
      WHERE i.project_id=:projectId AND i.id IN (:ids) ORDER BY i.id`, {
      replacements: { projectId, ids: [...ids] }, type: QueryTypes.SELECT, transaction,
    });
    return rows.map(row => {
      const { id, deviceId, label, ioType, revisionId } = row;
      const reference: SignalRangeReference = { id, deviceId, label, ioType, range: null };
      if (revisionId) {
        const value = JSON.parse(row.value_json) as EngineeringParameterValue;
        if (value.kind === 'range') {
          const token = digest({ kind: 'range', ...previewEngineeringRange(row) });
          reference.range = { id: revisionId, state: confirmationState(row, token), value };
        }
      }
      return reference;
    });
  }

  async get(projectId: number, actorId: number | undefined, subject: EngineeringSubject) {
    return this.database.transaction(async transaction => {
      await this.access.require(projectId, actorId, 'read', transaction);
      return this.state(projectId, subject, transaction);
    });
  }

  async compare(projectId: number, actorId: number | undefined, left: EngineeringSubject, right: EngineeringSubject) {
    return this.database.transaction(async transaction => {
      await this.access.require(projectId, actorId, 'read', transaction);
      const leftState = await this.state(projectId, left, transaction);
      const rightState = await this.state(projectId, right, transaction);
      return compareEngineeringParameters(leftState, rightState);
    });
  }

  async history(projectId: number, actorId: number | undefined, subject: EngineeringSubject, limit: number, offset: number) {
    return this.database.transaction(async transaction => {
      await this.access.require(projectId, actorId, 'read', transaction);
      await this.loadPreview(projectId, subject, transaction);
      const options = { type: QueryTypes.SELECT, replacements: { ...subjectBindings(projectId, subject), limit, offset }, transaction } as const;
      const [{ total }] = await this.database.query<{ total: number }>(`SELECT count(*) AS total FROM engineering_parameter_revisions WHERE ${subjectFilter}`, options);
      const rows = await this.database.query<RevisionRow>(`SELECT * FROM engineering_parameter_revisions
        WHERE ${subjectFilter} ORDER BY revision DESC LIMIT :limit OFFSET :offset`, options);
      return { items: rows.map(toRevision), total, limit, offset };
    });
  }

  async confirm(projectId: number, actorId: number, subject: EngineeringSubject, input: ConfirmEngineeringParameter) {
    return this.database.transaction({ type: Transaction.TYPES.IMMEDIATE }, async transaction => {
      const { status } = await this.access.require(projectId, actorId, 'edit', transaction);
      if (status === 'archived') throw new ApiError(409, 'PROJECT_ARCHIVED', 'Архивный проект доступен только для чтения');

      const hash = digest({ subject, actorId, input });
      const [prior] = await this.database.query<RevisionRow>('SELECT * FROM engineering_parameter_revisions WHERE project_id=:projectId AND id=:id', {
        type: QueryTypes.SELECT, replacements: { projectId, id: input.requestKey }, transaction,
      });
      if (prior) {
        if (hash !== prior.request_hash) throw new ApiError(409, 'ENGINEERING_REQUEST_CONFLICT', 'Этот ключ уже использован для другого решения');
        return toRevision(prior);
      }

      const { preview } = await this.loadPreview(projectId, subject, transaction);
      if (input.sourceToken !== digest(preview)) throw new ApiError(409, 'ENGINEERING_SOURCE_CHANGED', 'Исходные параметры изменились. Обновите предпросмотр');
      const current = await this.latest(projectId, subject, transaction);
      if ((current?.revision ?? 0) !== input.expectedRevision) throw new ApiError(409, 'ENGINEERING_REVISION_CHANGED', 'Появилась другая версия. Обновите предпросмотр');
      const decision = decide(preview, input.decision);
      const row: RevisionRow = {
        id: input.requestKey, revision: input.expectedRevision + 1, source_json: JSON.stringify(preview.source),
        source_token: input.sourceToken, value_json: JSON.stringify(decision.value), method: decision.method,
        note: decision.note, actor_id: actorId, recorded_at: new Date().toISOString(), request_hash: hash,
      };
      await this.insert(projectId, subject, row, transaction);
      return toRevision(row);
    });
  }

  async copyLatest(sourceProjectId: number, targetProjectId: number, devices: ReadonlyMap<number, number>, signals: ReadonlyMap<string, string>,
    actorId: number, recordedAt: string, transaction: Transaction) {
    const rows = await this.database.query<RevisionRow & { subject_kind: EngineeringSubject['kind']; subject_key: string }>(`
      SELECT r.* FROM engineering_parameter_revisions r WHERE r.project_id=:sourceProjectId AND NOT EXISTS (
        SELECT 1 FROM engineering_parameter_revisions newer WHERE newer.project_id=r.project_id AND newer.subject_kind=r.subject_kind
          AND newer.subject_key=r.subject_key AND newer.revision>r.revision)
      ORDER BY r.subject_kind,r.subject_key`, { type: QueryTypes.SELECT, replacements: { sourceProjectId }, transaction });
    for (const row of rows) {
      const { subject_kind: kind, subject_key: key } = row;
      const subject = kind === 'signal' ? { kind, id: signals.get(key) } : { kind, id: devices.get(Number(key)) };
      if (subject.id === undefined) throw new ApiError(409, 'ENGINEERING_COPY_SUBJECT_MISSING', 'Для параметров не найден объект в копии');
      const id = randomUUID();
      await this.insert(targetProjectId, subject as EngineeringSubject, {
        ...row, id, revision: 1, method: 'copied', actor_id: actorId, recorded_at: recordedAt, request_hash: digest(id),
      }, transaction);
    }
  }

  private async insert(projectId: number, subject: EngineeringSubject, row: RevisionRow, transaction: Transaction) {
    await this.database.query(`INSERT INTO engineering_parameter_revisions
      (project_id,id,subject_kind,subject_key,device_reference_id,signal_instance_id,revision,source_json,source_token,
       value_json,method,note,actor_id,recorded_at,request_hash)
      VALUES (:projectId,:id,:kind,:key,:deviceId,:signalId,:revision,:source_json,:source_token,
              :value_json,:method,:note,:actor_id,:recorded_at,:request_hash)`, {
      replacements: { ...subjectBindings(projectId, subject), ...row, deviceId: subject.kind === 'signal' ? null : subject.id,
        signalId: subject.kind === 'signal' ? subject.id : null }, transaction,
    });
  }
}
