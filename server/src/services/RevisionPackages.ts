import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import JSZip from 'jszip';
import { defaultSignalExportColumns, type ProjectExportInput } from '../contracts/exports';
import {
  releasePackageTemplates,
  type ReleasePackageEntry, type ReleasePackageInput, type ReleasePackageList, type ReleasePackageManifest,
  type ReleasePackageOptions, type ReleasePackagePreview, type ReleasePackageReportKind,
} from '../contracts/revisionPackages';
import type { RevisionFileDto } from '../contracts/revisions';
import { ApiError } from '../errors/ApiError';
import type { ProjectExportSnapshot } from './ProjectDeviceReader';
import type { ProjectExports } from './ProjectExports';
import type { ProjectRevisions } from './ProjectRevisions';

function selectDevices(snapshot: ProjectExportSnapshot, scope: ReleasePackageInput['scope']): ProjectExportSnapshot {
  if (scope.mode === 'all') return snapshot;
  const ids = new Set(scope.deviceIds);
  const devices = snapshot.devices.filter(item => ids.has(item.device.id));
  if (devices.length !== ids.size) {
    throw new ApiError(404, 'RELEASE_DEVICE_NOT_FOUND', 'Некоторые позиции отсутствуют в выбранном выпуске');
  }
  const signalCounts = { AI: 0, AO: 0, DI: 0, DO: 0 };
  for (const { device } of devices) {
    for (const type of Object.keys(signalCounts) as Array<keyof typeof signalCounts>) signalCounts[type] += device.signalCounts[type];
  }
  return {
    ...snapshot, scope: { mode: 'selected', deviceIds: devices.map(item => item.device.id) }, devices, signalCounts,
    assignments: snapshot.assignments.filter(item => ids.has(item.deviceId)),
    signalInstances: snapshot.signalInstances.filter(item => ids.has(item.deviceId)),
  };
}

function selectFiles(files: RevisionFileDto[], requested?: number[]) {
  if (!requested) return files;
  const ids = new Set(requested);
  const selected = files.filter(file => ids.has(file.id));
  if (selected.length !== ids.size) throw new ApiError(404, 'REVISION_FILE_NOT_FOUND', 'Некоторые версии файлов отсутствуют в выпуске');
  return selected;
}

type PackageSignal = ReturnType<typeof globalThis.AbortSignal.abort>;
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

function documentPath(file: RevisionFileDto) {
  const leaf = [...file.filename.normalize('NFC')].filter(char => char.charCodeAt(0) >= 32 && char.charCodeAt(0) !== 127)
    .join('').replace(/[\\/:*?"<>|]/g, '_').trim();
  const extension = /\.[a-z0-9]{1,12}$/i.exec(leaf)?.[0] ?? '';
  const stem = [...leaf.slice(0, leaf.length - extension.length)].slice(0, 48).join('').replace(/[. ]+$/, '');
  return `documents/v${file.versionNumber}-${file.id}-${stem || 'document'}${extension}`;
}

async function* checkedBytes(file: string, entry: RevisionFileDto, signal: PackageSignal) {
  const digest = createHash('sha256');
  let bytes = 0;
  for await (const block of createReadStream(file, { signal })) {
    bytes += block.length;
    if (bytes > entry.fileSize) throw new ApiError(409, 'REVISION_FILE_CHANGED', 'Файл не совпадает с сохранённой версией выпуска');
    digest.update(block);
    yield block;
  }
  if (bytes !== entry.fileSize || digest.digest('hex') !== entry.sha256) {
    throw new ApiError(409, 'REVISION_FILE_CHANGED', 'Файл не совпадает с сохранённой версией выпуска');
  }
}

type PackageArtifact = { file: string; filename: string; sha256: string; dispose: () => Promise<void> };

export class RevisionPackages {
  constructor(private readonly revisions: ProjectRevisions, private readonly exports: ProjectExports) {}

  async options(projectId: number, revisionId: string, { q, limit, offset }: ReleasePackageList): Promise<ReleasePackageOptions> {
    const snapshot = await this.revisions.snapshot(projectId, revisionId);
    const query = q.normalize('NFC').toLocaleLowerCase('ru');
    const matches = snapshot.devices.filter(({ device }) =>
      !query || [device.posDesignation, device.deviceType, device.systemCode].some(value => value?.normalize('NFC').toLocaleLowerCase('ru').includes(query)));
    const items = matches.slice(offset, offset + limit).map(({ device }) => ({
      id: device.id, designation: device.posDesignation, deviceType: device.deviceType, category: device.dataCategory, systemCode: device.systemCode,
    }));
    return { devices: { items, total: matches.length, limit, offset }, templates: Object.values(releasePackageTemplates) };
  }

  private async plan(projectId: number, revisionId: string, input: ReleasePackageInput) {
    const { files: retained, ...revision } = await this.revisions.detail(projectId, revisionId);
    const snapshot = selectDevices(await this.revisions.snapshot(projectId, revisionId), input.scope);
    if (!snapshot.devices.length) throw new ApiError(409, 'EXPORT_EMPTY', 'В выбранном выпуске нет устройств');
    const preview: ReleasePackagePreview = {
      template: releasePackageTemplates[input.template], scope: snapshot.scope.mode === 'selected' ? snapshot.scope : { mode: 'all' },
      devices: snapshot.devices.length, assignments: snapshot.assignments.length, signalCounts: snapshot.signalCounts,
      files: selectFiles(retained, input.documentVersionIds),
    };
    return { revision, snapshot, preview };
  }

  async preview(projectId: number, revisionId: string, input: ReleasePackageInput): Promise<ReleasePackagePreview> {
    return (await this.plan(projectId, revisionId, input)).preview;
  }

  async generate(projectId: number, revisionId: string, input: ReleasePackageInput, signal: PackageSignal): Promise<PackageArtifact> {
    const { revision, snapshot, preview } = await this.plan(projectId, revisionId, input);
    const reportContext = { ...revision, template: preview.template };
    const { scope } = preview;
    const reports: Array<{ kind: ReleasePackageReportKind; input: ProjectExportInput }> = [
      { kind: 'device-register', input: { kind: 'devices', format: 'xlsx', scope } },
      { kind: 'io-list', input: { kind: 'signals', format: 'xlsx', columns: [...defaultSignalExportColumns], scope } },
      { kind: 'questionnaires', input: { kind: 'questionnaire', format: preview.template.questionnaireFormat, scope } },
    ];
    const zip = new JSZip();
    const files: ReleasePackageEntry[] = [];
    const entryOptions = { date: new Date(revision.createdAt), createFolders: false };
    for (const report of reports) {
      signal.throwIfAborted();
      const rendered = await this.exports.renderSnapshot(snapshot, report.input, reportContext);
      const name = `reports/${report.kind}.${report.input.format}`;
      files.push({ kind: report.kind, path: name, bytes: rendered.buffer.length, sha256: hash(rendered.buffer), mediaType: rendered.mimeType });
      zip.file(name, rendered.buffer, entryOptions);
    }
    for (const entry of preview.files) {
      signal.throwIfAborted();
      const { file } = await this.revisions.download(projectId, revisionId, entry.id);
      const name = documentPath(entry);
      files.push({ kind: 'document', path: name, bytes: entry.fileSize, sha256: entry.sha256, versionId: entry.id,
        documentId: entry.documentId, documentName: entry.documentName, versionNumber: entry.versionNumber, originalFilename: entry.filename });
      zip.file(name, Readable.from(checkedBytes(file, entry, signal), { objectMode: false }), entryOptions);
    }
    const manifest: ReleasePackageManifest = {
      ...preview, formatVersion: 1, project: snapshot.project, revision, files, generatedAt: new Date().toISOString(),
    };
    zip.file('manifest.json', JSON.stringify(manifest, null, 2) + '\n', entryOptions);

    signal.throwIfAborted();
    const directory = await fs.mkdtemp(path.join(tmpdir(), 'asuopt-release-'));
    const dispose = () => fs.rm(directory, { recursive: true, force: true, maxRetries: 2 });
    const file = path.join(directory, 'release.zip');
    try {
      const digest = createHash('sha256');
      const checksum = new Transform({ transform(chunk: Buffer, _encoding, callback) { digest.update(chunk); callback(null, chunk); } });
      await pipeline(zip.generateNodeStream({ streamFiles: true, compression: 'STORE' }), checksum, createWriteStream(file, { flags: 'wx', mode: 0o600 }), { signal });
      const code = snapshot.project.code.replace(/[^A-Za-z0-9_-]/g, '_') || String(projectId);
      return { file, filename: `release-${code}-rev${revision.number}-${preview.template.id}.zip`, sha256: digest.digest('hex'), dispose };
    } catch (error) {
      await dispose();
      throw error;
    }
  }
}
