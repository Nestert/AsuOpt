import { createHash, randomUUID } from 'node:crypto';
import { QueryTypes, Transaction, type Sequelize } from 'sequelize';
import type { CommissioningAttemptDto, CommissioningCaseStatus, CommissioningSheetDto, CommissioningSheetSummary,
  CommissioningSignalSearch, CommissioningStage, CreateCommissioning, ListCommissioning, RecordCommissioningAttempt,
  ReviseCommissioning } from '../contracts/commissioning';
import { ApiError } from '../errors/ApiError';
import { CommissioningBasis, type CommissioningBasisCase } from './CommissioningBasis';
import { commissioningCaseStatus } from './commissioningStatus';
import { ProjectAccess } from './ProjectAccess';

type VersionRow = {
  project_id: number; sheet_id: string; stage: CommissioningStage; version: number;
  id: string; release_id: string; release_name: string; release_number: number; name: string;
  actor_id: number; created_at: string; request_hash: string;
};
type CaseRow = {
  id: string; snapshot_json: string; fingerprint: string; baseline_json: string;
  attempt_id: string | null; attempt_outcome: RecordCommissioningAttempt['outcome'] | null; sequence: number | null;
};
type Evidence = { id: number; documentId: number; name: string; versionNumber: number; filename: string; sha256: string | null };
type AttemptRow = {
  id: string; sheet_id: string; version: number; case_id: string; sequence: number;
  outcome: RecordCommissioningAttempt['outcome']; actual: string; performed_at: string;
  performer_id: number; performer_name: string; evidence_json: string | null; note: string | null;
  actor_id: number; recorded_at: string; request_hash: string;
};

const versionDto = (row: VersionRow): CommissioningSheetSummary => ({
  id: row.id, projectId: row.project_id, sheetId: row.sheet_id, stage: row.stage, version: row.version, name: row.name,
  release: { id: row.release_id, name: row.release_name, number: row.release_number }, actorId: row.actor_id, createdAt: row.created_at,
});
const attemptDto = (row: AttemptRow): CommissioningAttemptDto => ({
  id: row.id, sheetId: row.sheet_id, sheetVersion: row.version, caseId: row.case_id,
  sequence: row.sequence, outcome: row.outcome, actual: row.actual, performedAt: row.performed_at,
  performer: { id: row.performer_id, name: row.performer_name },
  evidence: row.evidence_json ? JSON.parse(row.evidence_json) as Evidence : null,
  note: row.note, actorId: row.actor_id, recordedAt: row.recorded_at,
});
function state(row: CaseRow, version: number): CommissioningCaseStatus {
  if (row.attempt_id && row.attempt_outcome) return { status: row.attempt_outcome, attempt: {
    id: row.attempt_id, sheetVersion: version, outcome: row.attempt_outcome,
  } };
  return JSON.parse(row.baseline_json) as CommissioningCaseStatus;
}
const versionFrom = `FROM commissioning_versions v JOIN commissioning_sheets s ON s.project_id=v.project_id AND s.id=v.sheet_id
  JOIN project_revisions r ON r.id=v.release_id AND r.project_id=v.project_id`;
const versionFields = 'v.*,s.stage,r.name AS release_name,r.number AS release_number';
const immediate = { type: Transaction.TYPES.IMMEDIATE };
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const missing = () => new ApiError(404, 'COMMISSIONING_NOT_FOUND', 'Лист или версия испытаний не найдены в проекте');
const versionChanged = () => new ApiError(409, 'COMMISSIONING_VERSION_CHANGED', 'Версия листа изменилась. Обновите данные');
const reused = () => new ApiError(409, 'COMMISSIONING_REQUEST_CONFLICT', 'Этот ключ уже использован в другом запросе');

export class ProjectCommissioning {
  private readonly access: ProjectAccess;
  private readonly basis: CommissioningBasis;
  constructor(private readonly database: Sequelize, storageRoot: string) {
    this.access = new ProjectAccess(database);
    this.basis = new CommissioningBasis(database, storageRoot);
  }

  private select<T extends object>(sql: string, replacements: Record<string, unknown>, transaction: Transaction) {
    return this.database.query<T>(sql, { replacements, type: QueryTypes.SELECT, transaction });
  }

  private async writable(projectId: number, actorId: number, transaction: Transaction) {
    const { status } = await this.access.require(projectId, actorId, 'edit', transaction);
    if (status === 'archived') throw new ApiError(409, 'PROJECT_ARCHIVED', 'Архивный проект доступен только для чтения');
  }

  private async version(projectId: number, sheetId: string, transaction: Transaction, version?: number) {
    const sql = `SELECT ${versionFields} ${versionFrom} WHERE v.project_id=:projectId AND v.sheet_id=:sheetId`;
    const [row] = await this.select<VersionRow>(sql + (version === undefined ? ' ORDER BY v.version DESC LIMIT 1' : ' AND v.version=:version'),
      { projectId, sheetId, version }, transaction);
    if (!row) throw missing();
    return row;
  }

  private async cases(row: VersionRow, transaction: Transaction) {
    return this.select<CaseRow>(`
      SELECT c.id,c.snapshot_json,c.fingerprint,c.baseline_json,a.id AS attempt_id,a.outcome AS attempt_outcome,a.sequence
      FROM commissioning_cases c LEFT JOIN commissioning_attempts a ON a.project_id=c.project_id AND a.sheet_id=c.sheet_id
      AND a.version=c.version AND a.case_id=c.id AND a.sequence=(
        SELECT max(last.sequence) FROM commissioning_attempts last
        WHERE last.project_id=c.project_id AND last.sheet_id=c.sheet_id AND last.version=c.version AND last.case_id=c.id)
      WHERE c.project_id=:project_id AND c.sheet_id=:sheet_id AND c.version=:version ORDER BY c.ordinal`, row, transaction);
  }

  async list(projectId: number, actorId: number | undefined, page: ListCommissioning) {
    return this.database.transaction(async transaction => {
      await this.access.require(projectId, actorId, 'read', transaction);
      const filter = `${versionFrom} WHERE v.project_id=:projectId AND (:stage IS NULL OR s.stage=:stage)
        AND v.version=(SELECT max(latest.version) FROM commissioning_versions latest
          WHERE latest.project_id=v.project_id AND latest.sheet_id=v.sheet_id)`;
      const parameters = { projectId, limit: page.limit, offset: page.offset, stage: page.stage ?? null };
      const [{ total }] = await this.select<{ total: number }>('SELECT count(*) AS total ' + filter, parameters, transaction);
      const rows = await this.select<VersionRow>(`SELECT ${versionFields} ${filter}
        ORDER BY v.created_at DESC,v.sheet_id LIMIT :limit OFFSET :offset`, parameters, transaction);
      return { limit: page.limit, offset: page.offset, total, items: rows.map(versionDto) };
    });
  }

  async listReleaseSignals(projectId: number, actorId: number | undefined, releaseId: string, page: CommissioningSignalSearch) {
    return this.database.transaction(async transaction => {
      await this.access.require(projectId, actorId, 'read', transaction);
      return this.basis.listSignals(projectId, releaseId, page, transaction);
    });
  }

  private async detail(row: VersionRow, transaction: Transaction, filter?: CommissioningCaseStatus['status']): Promise<CommissioningSheetDto> {
    const cases = (await this.cases(row, transaction)).map(entry => ({
      id: entry.id, basis: JSON.parse(entry.snapshot_json) as CommissioningBasisCase, ...state(entry, row.version),
    })).filter(entry => !filter || entry.status === filter);
    const ids = cases.flatMap(entry => entry.attempt ? [entry.attempt.id] : []);
    const attempts = ids.length ? await this.select<AttemptRow>(
      'SELECT * FROM commissioning_attempts WHERE project_id=:project_id AND sheet_id=:sheet_id AND id IN (:ids)',
      { ...row, ids }, transaction) : [];
    const displayed = new Map(attempts.map(entry => [entry.id, attemptDto(entry)]));
    return { ...versionDto(row), cases: cases.map(entry => ({ ...entry, attempt: entry.attempt ? displayed.get(entry.attempt.id)! : null })) };
  }

  async get(projectId: number, actorId: number | undefined, sheetId: string, version?: number, filter?: CommissioningCaseStatus['status']) {
    return this.database.transaction(async transaction => {
      await this.access.require(projectId, actorId, 'read', transaction);
      return this.detail(await this.version(projectId, sheetId, transaction, version), transaction, filter);
    });
  }

  async report(projectId: number, actorId: number | undefined, sheetId: string, version: number) {
    return this.database.transaction(async transaction => {
      await this.access.require(projectId, actorId, 'read', transaction);
      const record = await this.version(projectId, sheetId, transaction, version);
      const sheet = await this.detail(record, transaction);
      const current = await this.select<AttemptRow>(`SELECT a.* FROM commissioning_attempts a JOIN commissioning_cases c ON
        c.project_id=a.project_id AND c.sheet_id=a.sheet_id AND c.version=a.version AND c.id=a.case_id
        WHERE a.project_id=:projectId AND a.sheet_id=:sheetId AND a.version=:version ORDER BY c.ordinal,a.sequence`,
      { projectId, sheetId, version }, transaction);
      return { sheet, attempts: current.map(attemptDto) };
    });
  }

  async versions(projectId: number, actorId: number | undefined, sheetId: string, limit: number, offset: number) {
    return this.database.transaction(async transaction => {
      await this.access.require(projectId, actorId, 'read', transaction);
      await this.version(projectId, sheetId, transaction);
      const filter = ' WHERE v.project_id=:projectId AND v.sheet_id=:sheetId';
      const args = { projectId, sheetId, limit, offset };
      const [{ total }] = await this.select<{ total: number }>('SELECT count(*) AS total ' + versionFrom + filter, args, transaction);
      const items = await this.select<VersionRow>(`SELECT ${versionFields} ${versionFrom} ${filter}
        ORDER BY v.version DESC LIMIT :limit OFFSET :offset`, args, transaction);
      return { items: items.map(versionDto), total, limit, offset };
    });
  }

  async attempts(projectId: number, actorId: number | undefined, sheetId: string, caseId: string, version: number, limit: number, offset: number) {
    return this.database.transaction(async transaction => {
      await this.access.require(projectId, actorId, 'read', transaction);
      const args = { projectId, sheetId, caseId, version, limit, offset };
      const [exists] = await this.select('SELECT 1 FROM commissioning_cases WHERE project_id=:projectId AND sheet_id=:sheetId AND version=:version AND id=:caseId', args, transaction);
      if (!exists) throw missing();
      const from = 'FROM commissioning_attempts WHERE project_id=:projectId AND sheet_id=:sheetId AND version=:version AND case_id=:caseId';
      const [{ total }] = await this.select<{ total: number }>('SELECT count(*) AS total ' + from, args, transaction);
      const items = await this.select<AttemptRow>('SELECT * ' + from + ' ORDER BY sequence DESC LIMIT :limit OFFSET :offset', args, transaction);
      return { items: items.map(attemptDto), total, limit, offset };
    });
  }

  create(projectId: number, actorId: number, input: CreateCommissioning) { return this.write(projectId, actorId, null, input); }
  revise(projectId: number, actorId: number, sheetId: string, input: ReviseCommissioning) { return this.write(projectId, actorId, sheetId, input); }

  private async write(projectId: number, actorId: number, sheetId: string | null, input: CreateCommissioning | ReviseCommissioning) {
    return this.database.transaction(immediate, async transaction => {
      await this.writable(projectId, actorId, transaction);
      const hash = digest({ sheetId, actorId, input });
      const [prior] = await this.select<VersionRow>(`SELECT ${versionFields} ${versionFrom} WHERE v.project_id=:projectId AND v.id=:id`,
        { projectId, id: input.requestKey }, transaction);
      if (prior) {
        if (prior.request_hash !== hash) throw reused();
        return versionDto(prior);
      }

      const previous = sheetId ? await this.version(projectId, sheetId, transaction) : null;
      if ('expectedVersion' in input && previous?.version !== input.expectedVersion) throw versionChanged();
      const cases = await this.basis.read(projectId, input.content, transaction);
      const priorCases = previous ? await this.cases(previous, transaction) : [];
      const priorById = new Map(priorCases.map(row => [row.id, { ...state(row, previous!.version), fingerprint: row.fingerprint }]));
      const parameters = { projectId, sheetId: sheetId ?? randomUUID(), id: input.requestKey, version: (previous?.version ?? 0) + 1,
        releaseId: input.content.releaseId, name: input.content.name, actorId, timestamp: new Date().toISOString(), hash };
      if ('stage' in input) await this.database.query('INSERT INTO commissioning_sheets(project_id,id,stage) VALUES(:projectId,:sheetId,:stage)',
        { replacements: { ...parameters, stage: input.stage }, transaction });
      await this.database.query(`INSERT INTO commissioning_versions(project_id,sheet_id,version,id,release_id,name,actor_id,created_at,request_hash)
        VALUES(:projectId,:sheetId,:version,:id,:releaseId,:name,:actorId,:timestamp,:hash)`, { replacements: parameters, transaction });
      for (const [ordinal, current] of cases.entries()) {
        const caseId = current.snapshot.item.id;
        const baseline = commissioningCaseStatus(current.fingerprint, priorById.get(caseId));
        await this.database.query(`INSERT INTO commissioning_cases(project_id,sheet_id,version,id,ordinal,snapshot_json,fingerprint,baseline_json)
          VALUES(:projectId,:sheetId,:version,:caseId,:ordinal,:snapshot,:fingerprint,:baseline)`,
        { replacements: { ...parameters, caseId, ordinal, snapshot: JSON.stringify(current.snapshot),
          fingerprint: current.fingerprint, baseline: JSON.stringify(baseline) }, transaction });
      }
      return versionDto(await this.version(projectId, parameters.sheetId, transaction, parameters.version));
    });
  }

  async record(projectId: number, actorId: number, sheetId: string, caseId: string, input: RecordCommissioningAttempt) {
    return this.database.transaction(immediate, async transaction => {
      await this.writable(projectId, actorId, transaction);
      const hash = digest({ sheetId, caseId, actorId, input });
      const [prior] = await this.select<AttemptRow>('SELECT * FROM commissioning_attempts WHERE project_id=:projectId AND id=:id',
        { projectId, id: input.requestKey }, transaction);
      if (prior) {
        if (prior.request_hash !== hash) throw reused();
        return attemptDto(prior);
      }
      const current = await this.version(projectId, sheetId, transaction);
      if (current.version !== input.expectedVersion) throw versionChanged();
      const row = (await this.cases(current, transaction)).find(entry => entry.id === caseId);
      if (!row) throw missing();
      if ((state(row, current.version).attempt?.id ?? null) !== input.expectedAttemptId) {
        throw new ApiError(409, 'COMMISSIONING_ATTEMPT_CHANGED', 'Появился новый результат. Обновите данные');
      }
      const [performer] = await this.select<{ username: string }>(`
        SELECT u.username FROM users u JOIN project_members m ON m.user_id=u.id
        WHERE m.project_id=:projectId AND u.id=:performerId AND u.is_active=1`, { projectId, performerId: input.performerId }, transaction);
      if (!performer) throw new ApiError(404, 'COMMISSIONING_PERFORMER_NOT_FOUND', 'Действующий исполнитель не найден в проекте');
      const evidence = input.evidenceVersionId === null ? null : (await this.select<Evidence>(`
        SELECT v.id,d.id AS documentId,d.name,v.version_number AS versionNumber,v.filename,v.sha256 FROM document_versions v
        JOIN documents d ON d.id=v.document_id WHERE d.project_id=:projectId AND v.id=:evidence`,
      { projectId, evidence: input.evidenceVersionId }, transaction))[0];
      if (input.evidenceVersionId !== null && !evidence) throw new ApiError(404, 'COMMISSIONING_EVIDENCE_NOT_FOUND', 'Версия документа не найдена в проекте');
      const result: AttemptRow = {
        id: input.requestKey, sheet_id: sheetId, version: current.version, case_id: caseId, sequence: (row.sequence ?? 0) + 1,
        outcome: input.outcome, actual: input.actual, performed_at: new Date(input.performedAt).toISOString(),
        performer_id: input.performerId, performer_name: performer.username, evidence_json: evidence ? JSON.stringify(evidence) : null,
        note: input.note, actor_id: actorId, recorded_at: new Date().toISOString(), request_hash: hash,
      };
      await this.database.query(`INSERT INTO commissioning_attempts(project_id,sheet_id,version,case_id,id,sequence,outcome,actual,
        performed_at,performer_id,performer_name,evidence_json,note,actor_id,recorded_at,request_hash)
        VALUES(:projectId,:sheet_id,:version,:case_id,:id,:sequence,:outcome,:actual,:performed_at,:performer_id,:performer_name,
          :evidence_json,:note,:actor_id,:recorded_at,:request_hash)`, { replacements: { projectId, ...result }, transaction });
      return attemptDto(result);
    });
  }
}
