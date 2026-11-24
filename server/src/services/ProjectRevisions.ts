import { readExchangeIo, type EngineeringExchangeIo } from './EngineeringExchangeSource';
import { ProjectAccess } from './ProjectAccess';
import { ProjectCopyOrigins } from './ProjectCopyOrigins';
import type { RevisionComparisonDto } from '../contracts/revisions';
import { createHash, randomUUID } from 'crypto';
import { constants } from 'fs';
import fs from 'fs/promises';
import path from 'path';
import { QueryTypes, Sequelize, Transaction } from 'sequelize';
import { createRevisionSchema, CreateRevisionInput, RevisionDetailDto, RevisionFileDto, RevisionListInput, RevisionSummaryDto } from '../contracts/revisions';
import { ApiError } from '../errors/ApiError';
import { ensureOperationParent, fileHash, operationDirectory, storedFile } from '../storage/files';
import { ProjectDeviceReader, ProjectExportSnapshot } from './ProjectDeviceReader';
import { compareProjectRevisionDevices, ProjectRevisionSnapshot } from './ProjectRevisionDiff';

type SnapshotData = ProjectExportSnapshot & { engineeringIo?: EngineeringExchangeIo };
type RevisionRow = { id: string; project_id: number; number: number; name: string; comment: string; author_id: number; author_name: string; created_at: string; snapshot_sha256: string; fingerprint?: string; file_count?: number };
type FileRow = { version_id: number; document_id: number; document_name: string; version_number: number; filename: string; storage_path: string; file_size: number | null; sha256: string | null };
type RetainedFile = FileRow & { file_size: number; sha256: string };
const namespace = 'revision-files';
const maxBytes = 512 * 1024 * 1024;
const maxFiles = 1000;
const sha = (content: string) => createHash('sha256').update(content).digest('hex');
const immediate = { type: Transaction.TYPES.IMMEDIATE };
const downloadName = (filename: string) => {
  const leaf = filename.replace(/\\/g, '/').split('/').pop() ?? '';
  return [...leaf].filter(char => char.charCodeAt(0) >= 32 && char.charCodeAt(0) !== 127).join('').trim() || 'document';
};
const revisionMeta = 'id,project_id,number,name,comment,author_id,author_name,created_at,snapshot_sha256';
const excludedDeviceFields = new Set(['id', 'projectId', 'posDesignation', 'updatedAt', 'createdAt']);
const fileDto = (row: RetainedFile): RevisionFileDto => ({
  id: row.version_id, documentId: row.document_id, documentName: row.document_name, versionNumber: row.version_number, filename: row.filename, fileSize: row.file_size, sha256: row.sha256,
});
const summary = (row: RevisionRow, fileCount: number): RevisionSummaryDto => ({
  id: row.id, projectId: row.project_id, number: row.number, name: row.name, comment: row.comment, author: { id: row.author_id, name: row.author_name }, createdAt: row.created_at, snapshotSha256: row.snapshot_sha256, fileCount,
});

async function sync(file: string) {
  const handle = await fs.open(file, 'r');
  try { await handle.sync(); } finally { await handle.close(); }
}

function grouped<T>(items: readonly T[], deviceId: (_item: T) => number) {
  const groups = new Map<number, T[]>();
  for (const item of items) {
    const id = deviceId(item), list = groups.get(id);
    if (list) list.push(item);
    else groups.set(id, [item]);
  }
  return groups;
}

const parameterIdentity = new Set(['id', 'deviceReferenceId', 'deviceId', 'project_id', 'createdAt', 'updatedAt']);
const assignmentIdentity = new Set(['id', 'deviceId']);
const instanceIdentity = new Set(['id', 'projectId', 'deviceId', 'createdBy', 'createdAt', 'updatedAt', 'reviewedBy', 'reviewedAt']);
const without = (row: object | null, keys: Set<string>) => row && Object.fromEntries(Object.entries(row).filter(([key]) => !keys.has(key)));

function comparable(data: ProjectExportSnapshot, cross = false): ProjectRevisionSnapshot {
  const assignments = grouped(data.assignments, item => item.deviceId);
  const signals = grouped(data.signalInstances, item => item.deviceId);
  return { projectId: data.project.id, devices: data.devices.map(row => {
    const { id, posDesignation } = row.device;
    const device = Object.fromEntries(Object.entries(row.device).filter(([key]) => !excludedDeviceFields.has(key)));
    const instances = (signals.get(id) ?? []).map(({ designation: _designation, updatedAt: _updated, ...instance }) => instance).sort((a, b) => a.id.localeCompare(b.id, 'en'));
    return { id, designation: posDesignation, fields: JSON.parse(JSON.stringify({
      ...device, kip: cross ? without(row.kip, parameterIdentity) : row.kip, zra: cross ? without(row.zra, parameterIdentity) : row.zra,
      assignments: (assignments.get(id) ?? []).sort((a, b) => cross ? a.signalId - b.signalId : a.id - b.id).map(item => cross ? without(item, assignmentIdentity) : item),
      instances: cross ? instances.map(item => without(item, instanceIdentity)).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b), 'en')) : instances,
    })) };
  }) };
}

/** Project revisions own files under a UUID namespace. Creation and orphan cleanup
 * use the same SQLite writer lock; a directory with a committed revision survives recovery. */
export class ProjectRevisions {
  private readonly reader: ProjectDeviceReader;
  constructor(private readonly database: Sequelize, private readonly storageRoot: string) { this.reader = new ProjectDeviceReader(database); }

  private select<T extends object>(sql: string, replacements: Record<string, unknown>, transaction?: Transaction) {
    return this.database.query<T>(sql, { replacements, transaction, type: QueryTypes.SELECT });
  }

  private async project(projectId: number, transaction?: Transaction) {
    const [row] = await this.select<{ status: string }>('SELECT status FROM projects WHERE id=:projectId', { projectId }, transaction);
    if (!row) throw new ApiError(404, 'PROJECT_NOT_FOUND', 'Проект не найден');
    return row;
  }

  private async row(projectId: number, id: string, transaction?: Transaction) {
    const [row] = await this.select<RevisionRow>(`SELECT ${revisionMeta} FROM project_revisions WHERE project_id=:projectId AND id=:id`, { projectId, id }, transaction);
    if (!row) throw new ApiError(404, 'REVISION_NOT_FOUND', 'Выпуск не найден в проекте');
    return row;
  }

  private async detailRow(row: RevisionRow, transaction?: Transaction): Promise<RevisionDetailDto> {
    const files = await this.select<RetainedFile>('SELECT * FROM project_revision_files WHERE revision_id=:id ORDER BY document_id,version_number,version_id', { id: row.id }, transaction);
    return { ...summary(row, files.length), files: files.map(fileDto) };
  }

  async list(projectId: number, input: RevisionListInput) {
    return this.database.transaction(async transaction => {
      await this.project(projectId, transaction);
      const [{ total }] = await this.select<{ total: number }>('SELECT COUNT(*) AS total FROM project_revisions WHERE project_id=:projectId', { projectId }, transaction);
      const rows = await this.select<RevisionRow>(`SELECT ${revisionMeta},
        (SELECT COUNT(*) FROM project_revision_files f WHERE f.revision_id=r.id) AS file_count
        FROM project_revisions r WHERE project_id=:projectId ORDER BY number DESC LIMIT :limit OFFSET :offset`, { projectId, ...input }, transaction);
      return { total, ...input, items: rows.map(row => summary(row, row.file_count ?? 0)) };
    });
  }

  async detail(projectId: number, id: string) { return this.detailRow(await this.row(projectId, id)); }

  async snapshot(projectId: number, id: string, transaction?: Transaction): Promise<SnapshotData> {
    const [row] = await this.select<{ snapshot_json: string; snapshot_sha256: string }>('SELECT snapshot_json,snapshot_sha256 FROM project_revisions WHERE project_id=:projectId AND id=:id', { projectId, id }, transaction);
    if (!row) throw new ApiError(404, 'REVISION_NOT_FOUND', 'Выпуск не найден в проекте');
    if (sha(row.snapshot_json) !== row.snapshot_sha256) throw new ApiError(409, 'REVISION_SNAPSHOT_CHANGED', 'Контрольная сумма выпуска не совпадает');
    const { version, data } = JSON.parse(row.snapshot_json) as { version: number; data: SnapshotData };
    if (version !== 1 || data?.project?.id !== projectId) throw new ApiError(409, 'REVISION_SNAPSHOT_INVALID', 'Формат выпуска не поддерживается');
    return data;
  }

  async relatedProjects(projectId: number, userId: number) {
    await this.project(projectId);
    return new ProjectCopyOrigins(this.database).related(projectId, userId);
  }

  async compare(projectId: number, beforeId: string, afterId: string, targetProjectId = projectId, accessUserId?: number): Promise<RevisionComparisonDto> {
    return this.database.transaction(async transaction => {
      if (accessUserId !== undefined && targetProjectId !== projectId) {
        await new ProjectAccess(this.database).require(targetProjectId, accessUserId, 'read', transaction);
      }
      const before = await this.snapshot(projectId, beforeId, transaction);
      const after = await this.snapshot(targetProjectId, afterId, transaction);
      if (targetProjectId === projectId) return { beforeId, afterId, devices: compareProjectRevisionDevices(comparable(before), comparable(after)) };
      const origins = new ProjectCopyOrigins(this.database);
      await origins.confirmFamily(projectId, targetProjectId, transaction);
      const maps = { before: await origins.devices(projectId, transaction), after: await origins.devices(targetProjectId, transaction) };
      return { beforeId, afterId, match: 'copyOrigin', devices: compareProjectRevisionDevices(comparable(before, true), comparable(after, true), maps) };
    });
  }

  async download(projectId: number, id: string, versionId: number) {
    await this.row(projectId, id);
    const [row] = await this.select<RetainedFile>('SELECT * FROM project_revision_files WHERE revision_id=:id AND version_id=:versionId', { id, versionId });
    if (!row) throw new ApiError(404, 'REVISION_FILE_NOT_FOUND', 'Файл не найден в выпуске');
    const file = await storedFile(this.storageRoot, row.storage_path);
    if ((await fs.stat(file)).size !== row.file_size || await fileHash(file) !== row.sha256) {
      throw new ApiError(409, 'REVISION_FILE_CHANGED', 'Файл не совпадает с сохранённой версией выпуска');
    }
    return { file, filename: row.filename };
  }

  async recover() {
    await this.database.transaction(immediate, async transaction => {
      await ensureOperationParent(this.storageRoot, namespace);
      const parent = path.join(this.storageRoot, namespace);
      for (const entry of await fs.readdir(parent, { withFileTypes: true })) {
        if (!entry.isDirectory() || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/.test(entry.name)) continue;
        if (!(await this.select('SELECT 1 FROM project_revisions WHERE id=:id', { id: entry.name }, transaction)).length) {
          await fs.rm(operationDirectory(this.storageRoot, `${namespace}/${entry.name}`, namespace), { recursive: true, force: true });
        }
      }
    });
  }

  private async sources(projectId: number, versionIds: number[] | undefined, transaction: Transaction) {
    if (versionIds?.length === 0) return [];
    const predicate = versionIds
      ? 'v.id IN (:versionIds)'
      : 'v.id=(SELECT latest.id FROM document_versions latest WHERE latest.document_id=d.id ORDER BY latest.version_number DESC,latest.id DESC LIMIT 1)';
    const rows = await this.select<FileRow>(`SELECT v.id AS version_id,d.id AS document_id,d.name AS document_name,v.version_number,v.filename,v.storage_path,v.file_size,v.sha256
      FROM documents d JOIN document_versions v ON v.document_id=d.id WHERE d.project_id=:projectId AND ${predicate}
      ORDER BY d.id,v.version_number,v.id LIMIT :limit`, { projectId, ...(versionIds ? { versionIds } : {}), limit: maxFiles + 1 }, transaction);
    if (versionIds && rows.length !== versionIds.length) throw new ApiError(404, 'REVISION_FILE_NOT_FOUND', 'Некоторые версии отсутствуют в выбранном проекте');
    if (rows.length > maxFiles) throw new ApiError(413, 'REVISION_TOO_MANY_FILES', 'Выберите не более 1000 версий файлов');
    return rows;
  }

  private async retainFiles(id: string, directory: string, sources: FileRow[], transaction: Transaction) {
    let bytes = 0;
    for (const source of sources) {
      const original = await storedFile(this.storageRoot, source.storage_path);
      const size = (await fs.stat(original)).size;
      bytes += size;
      if (bytes > maxBytes) throw new ApiError(413, 'REVISION_FILES_TOO_LARGE', 'Объём файлов выпуска превышает 512 МиБ. Сократите набор версий');
      const hash = await fileHash(original);
      if ((source.file_size !== null && size !== source.file_size) || (source.sha256 !== null && hash !== source.sha256)) {
        throw new ApiError(409, 'REVISION_SOURCE_CHANGED', 'Исходный файл не совпадает с сохранённой версией');
      }
      const destination = path.join(directory, String(source.version_id));
      await fs.copyFile(original, destination, constants.COPYFILE_EXCL);
      if ((await fs.stat(destination)).size !== size || await fileHash(destination) !== hash) {
        throw new ApiError(409, 'REVISION_SOURCE_CHANGED', 'Исходный файл изменился во время сохранения выпуска');
      }
      await sync(destination);
      await this.database.query(`INSERT INTO project_revision_files(revision_id,version_id,document_id,document_name,version_number,filename,storage_path,file_size,sha256)
        VALUES(:id,:version_id,:document_id,:document_name,:version_number,:filename,:storage_path,:file_size,:sha256)`,
      { transaction, replacements: { ...source, id, filename: downloadName(source.filename), storage_path: `uploads/${namespace}/${id}/${source.version_id}`, file_size: size, sha256: hash } });
    }
    for (const folder of [directory, path.dirname(directory), this.storageRoot]) await sync(folder);
  }

  async create(projectId: number, raw: CreateRevisionInput, authorId: number) {
    const { requestKey, name, comment, versionIds } = createRevisionSchema.parse(raw);
    const fingerprint = sha(JSON.stringify({ name, comment, versionIds: versionIds?.sort((a, b) => a - b) ?? null }));
    const id = randomUUID(), directory = operationDirectory(this.storageRoot, `${namespace}/${id}`, namespace);
    let created = false;
    try {
      return await this.database.transaction(immediate, async transaction => {
        const project = await this.project(projectId, transaction);
        const [prior] = await this.select<RevisionRow>(`SELECT ${revisionMeta},fingerprint FROM project_revisions WHERE project_id=:projectId AND author_id=:authorId AND request_key=:requestKey`, { projectId, authorId, requestKey }, transaction);
        if (prior) {
          if (prior.fingerprint !== fingerprint) throw new ApiError(409, 'REVISION_REQUEST_CONFLICT', 'Ключ уже использован для другого выпуска');
          return this.detailRow(prior, transaction);
        }
        if (project.status === 'archived') throw new ApiError(409, 'PROJECT_ARCHIVED', 'Архивный проект доступен только для чтения');
        const [actor] = await this.select<{ username: string }>('SELECT username FROM users WHERE id=:authorId', { authorId }, transaction);
        if (!actor) throw new ApiError(401, 'REVISION_AUTHOR_NOT_FOUND', 'Войдите в систему заново');
        const [sequence] = await this.select<{ number: number }>('SELECT COALESCE(MAX(number),0)+1 AS number FROM project_revisions WHERE project_id=:projectId', { projectId }, transaction);
        const data: SnapshotData = await this.reader.exportSnapshot(projectId, { mode: 'all' }, transaction);
        data.engineeringIo = await readExchangeIo(this.database, projectId, transaction);
        const snapshot = JSON.stringify({ version: 1, data });
        const sources = await this.sources(projectId, versionIds, transaction);
        if (sources.length) {
          await ensureOperationParent(this.storageRoot, namespace);
          await fs.mkdir(directory);
          created = true;
          await this.retainFiles(id, directory, sources, transaction);
        }
        await this.database.query(`INSERT INTO project_revisions(id,project_id,number,name,comment,author_id,author_name,created_at,request_key,fingerprint,snapshot_json,snapshot_sha256)
          VALUES(:id,:projectId,:number,:name,:comment,:authorId,:authorName,:createdAt,:requestKey,:fingerprint,:snapshot,:snapshotSha)`,
        { transaction, replacements: { id, projectId, number: sequence.number, name, comment, authorId, authorName: actor.username, createdAt: new Date().toISOString(), requestKey, fingerprint, snapshot, snapshotSha: sha(snapshot) } });
        return this.detailRow(await this.row(projectId, id, transaction), transaction);
      });
    } catch (error) {
      if (created) {
        // If the commit state is unknown, preserve the files for startup recovery.
        await this.database.transaction(immediate, async transaction => {
          if (!(await this.select('SELECT 1 FROM project_revisions WHERE id=:id', { id }, transaction)).length) {
            await fs.rm(directory, { recursive: true, force: true });
          }
        }).catch(() => undefined);
      }
      throw error;
    }
  }
}
