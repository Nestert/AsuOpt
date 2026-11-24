import { createHash, randomUUID } from 'node:crypto';
import { QueryTypes, Transaction, type Sequelize } from 'sequelize';
import type { ControlLoopContent, ControlLoopDetail, ControlLoopReferences, ControlLoopReview, ControlLoopSummary,
  ControlLoopVersion, ControlLoopVersionSummary, CreateControlLoop, ListControlLoops, ReviewControlLoop, SaveControlLoop } from '../contracts/controlLoops';
import { ApiError } from '../errors/ApiError';
import { checkControlLoop } from './controlLoopChecks';
import { ProjectAccess } from './ProjectAccess';
import { ProjectEngineeringParameters } from './ProjectEngineeringParameters';
type VersionRow = {
  project_id: number; loop_id: string; code: string; id: string; version: number;
  content_json: string; name_key: string; references_json: string; actor_id: number; created_at: string; request_hash: string;
};
type ReviewRow = {
  loop_id: string; version: number; id: string; check_token: string;
  note: string; actor_id: number; reviewed_at: string; request_hash: string;
};

const immediate = { type: Transaction.TYPES.IMMEDIATE };
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const codeKey = (value: string) => value.normalize('NFC').toLowerCase();
const noLoop = () => new ApiError(404, 'CONTROL_LOOP_NOT_FOUND', 'Контур не найден в проекте');
const conflict = () => new ApiError(409, 'CONTROL_LOOP_CHANGED', 'Появилась другая версия контура. Обновите данные');
const requestConflict = () => new ApiError(409, 'CONTROL_LOOP_REQUEST_CONFLICT', 'Этот ключ уже использован для другой операции');

const fromVersion = (row: VersionRow): ControlLoopVersion => ({
  id: row.id, loopId: row.loop_id, projectId: row.project_id, code: row.code, version: row.version,
  content: JSON.parse(row.content_json) as ControlLoopContent, references: JSON.parse(row.references_json) as ControlLoopReferences,
  actorId: row.actor_id, createdAt: row.created_at,
});
const fromReview = (row: ReviewRow): ControlLoopReview => ({
  id: row.id, loopId: row.loop_id, version: row.version, checkToken: row.check_token,
  note: row.note, actorId: row.actor_id, reviewedAt: row.reviewed_at,
});
const versionSelect = 'SELECT v.*,l.code FROM control_loop_versions v JOIN control_loops l ON l.project_id=v.project_id AND l.id=v.loop_id';

export class ProjectControlLoops {
  private readonly access: ProjectAccess;
  private readonly parameters: ProjectEngineeringParameters;

  constructor(private readonly database: Sequelize) {
    this.access = new ProjectAccess(database);
    this.parameters = new ProjectEngineeringParameters(database);
  }

  private select<T extends object>(sql: string, replacements: Record<string, unknown>, transaction: Transaction) {
    return this.database.query<T>(sql, { replacements, type: QueryTypes.SELECT, transaction });
  }

  private async requireEdit(projectId: number, actorId: number, transaction: Transaction) {
    const access = await this.access.require(projectId, actorId, 'edit', transaction);
    if (access.status === 'archived') throw new ApiError(409, 'PROJECT_ARCHIVED', 'Архивный проект доступен только для чтения');
  }

  private async references(projectId: number, content: ControlLoopContent, transaction: Transaction): Promise<ControlLoopReferences> {
    const { deviceIds, signalIds, source } = content;
    const devices = deviceIds.length ? await this.select<ControlLoopReferences['devices'][number]>(
      'SELECT id,posDesignation AS label FROM device_references WHERE project_id=:projectId AND id IN (:deviceIds) ORDER BY id',
      { projectId, deviceIds }, transaction) : [];
    const signals = await this.parameters.readSignalRanges(projectId, signalIds, transaction);
    const versions = source.documentVersionId === null ? [] : await this.select<NonNullable<ControlLoopReferences['source']>>(
      `SELECT v.id,d.id AS documentId,d.name AS label,v.version_number AS number FROM document_versions v
        JOIN documents d ON d.id=v.document_id WHERE d.project_id=:projectId AND v.id=:versionId`,
      { projectId, versionId: source.documentVersionId }, transaction);
    return { devices, signals, source: versions[0] ?? null };
  }

  private async version(projectId: number, loopId: string, transaction: Transaction, version?: number) {
    const [row] = await this.select<VersionRow>(versionSelect + ' WHERE v.project_id=:projectId AND v.loop_id=:loopId'
      + (version === undefined ? ' ORDER BY v.version DESC LIMIT 1' : ' AND v.version=:version'),
    { projectId, loopId, version }, transaction);
    if (!row) throw noLoop();
    return fromVersion(row);
  }

  async list(projectId: number, actorId: number | undefined, page: ListControlLoops) {
    return this.database.transaction(async transaction => {
      await this.access.require(projectId, actorId, 'read', transaction);
      const from = `FROM control_loops l JOIN control_loop_versions v ON v.project_id=l.project_id AND v.loop_id=l.id
        AND v.version=(SELECT max(newer.version) FROM control_loop_versions newer WHERE newer.project_id=l.project_id AND newer.loop_id=l.id)
        WHERE l.project_id=:projectId AND (:q='' OR instr(l.code_key,:q)>0 OR instr(v.name_key,:q)>0)`;
      const args = { projectId, q: codeKey(page.q), limit: page.limit, offset: page.offset };
      const [{ total }] = await this.select<{ total: number }>('SELECT count(*) AS total ' + from, args, transaction);
      const items = await this.select<ControlLoopSummary>(
        `SELECT l.id,l.code,json_extract(v.content_json,'$.name') AS name,v.version,v.created_at AS createdAt ${from}
          ORDER BY l.code_key,l.id LIMIT :limit OFFSET :offset`, args, transaction);
      return { items, total, limit: page.limit, offset: page.offset };
    });
  }

  private async check(projectId: number, revision: ControlLoopVersion, transaction: Transaction): Promise<ControlLoopDetail> {
    const current = await this.references(projectId, revision.content, transaction);
    const signals = new Map(current.signals.map(signal => [signal.id, signal]));
    const issues = checkControlLoop(revision.content, signals);
    const devices = new Set(current.devices.map(device => device.id));
    for (const id of revision.content.deviceIds) {
      if (!devices.has(id)) issues.push({ code: 'device_missing', deviceId: id });
    }
    if (revision.content.source.documentVersionId !== null && !current.source) issues.push({ code: 'source_missing' });
    for (const label of revision.references.unlinked ?? []) issues.push({ code: 'copied_reference_missing', label });
    const interpretedSignals = new Set<string>();
    for (const rule of revision.content.rules) {
      if (rule.condition.kind === 'threshold') interpretedSignals.add(rule.condition.signalId);
      if (rule.action?.kind === 'value') interpretedSignals.add(rule.action.signalId);
    }
    for (const former of revision.references.signals) {
      const signal = signals.get(former.id);
      if (interpretedSignals.has(former.id) && signal?.range?.id && signal.range.id !== former.range?.id) {
        issues.push({ code: 'range_changed', signalId: former.id });
      }
    }
    const checkToken = digest({ revisionId: revision.id, current, issues });
    const [previous] = await this.select<ReviewRow>(`SELECT * FROM control_loop_reviews
      WHERE project_id=:projectId AND loop_id=:loopId AND version=:version AND check_token=:checkToken`,
    { projectId, loopId: revision.loopId, version: revision.version, checkToken }, transaction);
    return { revision, issues, checkToken, review: previous ? fromReview(previous) : null };
  }

  async get(projectId: number, actorId: number | undefined, loopId: string) {
    return this.database.transaction(async transaction => {
      await this.access.require(projectId, actorId, 'read', transaction);
      return this.check(projectId, await this.version(projectId, loopId, transaction), transaction);
    });
  }

  async history(projectId: number, actorId: number | undefined, loopId: string, page: Pick<ListControlLoops,'limit'|'offset'>) {
    return this.database.transaction(async transaction => {
      await this.access.require(projectId, actorId, 'read', transaction);
      await this.version(projectId, loopId, transaction);
      const args = { projectId, loopId, ...page };
      const [{ total }] = await this.select<{ total: number }>(
        'SELECT count(*) AS total FROM control_loop_versions WHERE project_id=:projectId AND loop_id=:loopId', args, transaction);
      const items = await this.select<ControlLoopVersionSummary>(
        `SELECT id,version,actor_id AS actorId,created_at AS createdAt FROM control_loop_versions
          WHERE project_id=:projectId AND loop_id=:loopId ORDER BY version DESC LIMIT :limit OFFSET :offset`, args, transaction);
      return { items, total, ...page };
    });
  }

  async historical(projectId: number, actorId: number | undefined, loopId: string, version: number) {
    return this.database.transaction(async transaction => {
      await this.access.require(projectId, actorId, 'read', transaction);
      const revision = await this.version(projectId, loopId, transaction, version);
      const rows = await this.select<ReviewRow>(`SELECT * FROM control_loop_reviews
        WHERE project_id=:projectId AND loop_id=:loopId AND version=:version ORDER BY reviewed_at,id`, { projectId, loopId, version }, transaction);
      return { revision, reviews: rows.map(fromReview) };
    });
  }

  create(projectId: number, actorId: number, input: CreateControlLoop) {
    return this.write(projectId, actorId, null, input);
  }

  save(projectId: number, actorId: number, loopId: string, input: SaveControlLoop) {
    return this.write(projectId, actorId, loopId, input);
  }

  private async write(projectId: number, actorId: number, loopId: string | null, input: CreateControlLoop | SaveControlLoop) {
    return this.database.transaction(immediate, async transaction => {
      await this.requireEdit(projectId, actorId, transaction);
      const requestHash = digest({ loopId, actorId, input });
      const [prior] = await this.select<VersionRow>(versionSelect + ' WHERE v.project_id=:projectId AND v.id=:id',
        { projectId, id: input.requestKey }, transaction);
      if (prior) {
        if (prior.request_hash !== requestHash) throw requestConflict();
        return fromVersion(prior);
      }
      const { content } = input;
      const refs = await this.references(projectId, content, transaction);
      if (refs.devices.length !== content.deviceIds.length || refs.signals.length !== content.signalIds.length ||
        (content.source.documentVersionId !== null && refs.source === null)) {
        throw new ApiError(404, 'CONTROL_LOOP_REFERENCE_NOT_FOUND', 'Ссылка на устройство, сигнал или версию документа не найдена в проекте');
      }
      if ('expectedVersion' in input) {
        const current = await this.version(projectId, loopId!, transaction);
        if (input.expectedVersion !== current.version) throw conflict();
        return this.insertVersion(projectId, current.loopId, current.code, current.version + 1, content, refs,
          input.requestKey, requestHash, actorId, new Date().toISOString(), transaction);
      }
      const key = codeKey(input.code);
      const [existing] = await this.select('SELECT 1 FROM control_loops WHERE project_id=:projectId AND code_key=:key', { projectId, key }, transaction);
      if (existing) throw new ApiError(409, 'CONTROL_LOOP_CODE_EXISTS', 'Контур с таким обозначением уже есть в проекте');
      const newId = randomUUID();
      await this.database.query('INSERT INTO control_loops(project_id,id,code,code_key) VALUES (:projectId,:id,:code,:key)',
        { replacements: { projectId, id: newId, code: input.code, key }, transaction });
      return this.insertVersion(projectId, newId, input.code, 1, content, refs,
        input.requestKey, requestHash, actorId, new Date().toISOString(), transaction);
    });
  }

  private async insertVersion(projectId: number, loopId: string, code: string, version: number, content: ControlLoopContent,
    references: ControlLoopReferences, id: string, requestHash: string, actorId: number, createdAt: string, transaction: Transaction) {
    const row: VersionRow = { project_id: projectId, loop_id: loopId, code, id, version, content_json: JSON.stringify(content), name_key: codeKey(content.name),
      references_json: JSON.stringify(references), actor_id: actorId, created_at: createdAt, request_hash: requestHash };
    await this.database.query(`INSERT INTO control_loop_versions(project_id,loop_id,id,version,content_json,name_key,references_json,actor_id,created_at,request_hash)
      VALUES (:project_id,:loop_id,:id,:version,:content_json,:name_key,:references_json,:actor_id,:created_at,:request_hash)`, { replacements: row, transaction });
    return fromVersion(row);
  }

  async review(projectId: number, actorId: number, loopId: string, input: ReviewControlLoop) {
    return this.database.transaction(immediate, async transaction => {
      await this.requireEdit(projectId, actorId, transaction);
      const requestHash = digest({ loopId, actorId, input });
      const [prior] = await this.select<ReviewRow>('SELECT * FROM control_loop_reviews WHERE project_id=:projectId AND id=:id',
        { projectId, id: input.requestKey }, transaction);
      if (prior) {
        if (prior.request_hash !== requestHash) throw requestConflict();
        return fromReview(prior);
      }
      const revision = await this.version(projectId, loopId, transaction);
      if (revision.version !== input.expectedVersion) throw conflict();
      const check = await this.check(projectId, revision, transaction);
      if (input.checkToken !== check.checkToken) throw new ApiError(409, 'CONTROL_LOOP_CHECK_CHANGED', 'Данные проверки изменились. Обновите контур');
      if (check.issues.length) throw new ApiError(409, 'CONTROL_LOOP_ISSUES', 'Устраните замечания к контуру перед подтверждением');
      if (check.review) throw new ApiError(409, 'CONTROL_LOOP_ALREADY_REVIEWED', 'Эта версия уже проверена');
      const row: ReviewRow = { loop_id: loopId, version: revision.version, id: input.requestKey, check_token: check.checkToken,
        note: input.note, actor_id: actorId, reviewed_at: new Date().toISOString(), request_hash: requestHash };
      await this.database.query(`INSERT INTO control_loop_reviews(project_id,loop_id,version,id,check_token,note,actor_id,reviewed_at,request_hash)
        VALUES (:projectId,:loop_id,:version,:id,:check_token,:note,:actor_id,:reviewed_at,:request_hash)`,
      { replacements: { projectId, ...row }, transaction });
      return fromReview(row);
    });
  }

  async copyLatest(sourceId: number, targetId: number, maps: {
    devices: ReadonlyMap<number, number>; signals: ReadonlyMap<string, string>; documentVersions: ReadonlyMap<number, number>;
  }, actorId: number, timestamp: string, transaction: Transaction) {
    const rows = await this.select<VersionRow>(versionSelect + ` WHERE v.project_id=:sourceId AND v.version=(
      SELECT max(newer.version) FROM control_loop_versions newer WHERE newer.project_id=v.project_id AND newer.loop_id=v.loop_id)
      ORDER BY v.loop_id`, { sourceId }, transaction);
    for (const row of rows) {
      const { code, content, references } = fromVersion(row);
      const signalIds = new Map(content.signalIds.map(id => [id, maps.signals.get(id) ?? randomUUID()]));
      const unlinked = [...(references.unlinked ?? [])];
      const deviceIds = content.deviceIds.flatMap(id => {
        const copied = maps.devices.get(id);
        if (copied !== undefined) return [copied];
        unlinked.push(references.devices.find(device => device.id === id)?.label ?? `Устройство № ${id}`);
        return [];
      });
      const sourceId = content.source.documentVersionId;
      const documentVersionId = sourceId === null ? null : maps.documentVersions.get(sourceId) ?? null;
      if (sourceId !== null && documentVersionId === null) unlinked.push(references.source?.label ?? content.source.title);
      const copiedContent: ControlLoopContent = {
        ...content, deviceIds, signalIds: [...signalIds.values()], source: { ...content.source, documentVersionId },
        rules: content.rules.map(rule => ({
          ...rule, id: randomUUID(), condition: { ...rule.condition, signalId: signalIds.get(rule.condition.signalId)! },
          action: !rule.action || rule.action.kind === 'notify' ? rule.action : { ...rule.action, signalId: signalIds.get(rule.action.signalId)! },
        })),
      };
      const copiedReferences = await this.references(targetId, copiedContent, transaction);
      if (unlinked.length) copiedReferences.unlinked = unlinked;
      const unlinkedSignals = [...references.signals, ...(references.unlinkedSignals ?? [])]
        .filter(signal => !maps.signals.has(signal.id)).map(signal => ({ id: signalIds.get(signal.id)!, label: signal.label }));
      if (unlinkedSignals.length) copiedReferences.unlinkedSignals = unlinkedSignals;
      const loopId = randomUUID(), id = randomUUID();
      await this.database.query('INSERT INTO control_loops(project_id,id,code,code_key) VALUES (:projectId,:id,:code,:key)',
        { replacements: { projectId: targetId, id: loopId, code, key: codeKey(code) }, transaction });
      await this.insertVersion(targetId, loopId, code, 1, copiedContent, copiedReferences, id, digest(id), actorId, timestamp, transaction);
    }
  }
}
