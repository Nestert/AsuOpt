import type { Sequelize } from 'sequelize';
import type { DocumentField, DocumentFieldAssistantQuery, DocumentFieldEvidence, DocumentFieldPreview, DocumentFieldSuggestion } from '../contracts/documentFieldAssistant';
import { ApiError } from '../errors/ApiError';
import { DeviceDocuments } from './DeviceDocuments';
import { documentStorage } from './DocumentStorage';
import { inspectDocumentFields } from './PdfInspection';
import { ProjectDeviceReader } from './ProjectDeviceReader';

const fields: DocumentField[] = ['manufacturer', 'article'];

function compareFields(evidence: DocumentFieldEvidence[], kip: Record<string, unknown> | null): DocumentFieldSuggestion[] {
  return fields.flatMap(field => {
    const candidates = evidence.filter(entry => entry.field === field);
    if (!candidates.length) return [];
    const raw = kip?.[field];
    const current = typeof raw === 'string' ? raw : null;
    const distinct = new Set(candidates.map(entry => entry.value));
    const state = distinct.size > 1 ? 'ambiguous'
      : !current?.trim() ? 'fill'
      : current.trim().normalize('NFC') === candidates[0].value ? 'match' : 'different';
    return [{ field, current, state, candidates }];
  });
}

export class DocumentFieldAssistant {
  private readonly links: DeviceDocuments;
  private readonly reader: ProjectDeviceReader;

  constructor(private readonly database: Sequelize, private readonly storageRoot: string) {
    this.links = new DeviceDocuments(database);
    this.reader = new ProjectDeviceReader(database);
  }

  async preview(projectId: number, deviceId: number, linkId: number, query: DocumentFieldAssistantQuery,
    signal: globalThis.AbortSignal): Promise<DocumentFieldPreview> {
    const link = await this.links.get(projectId, deviceId, linkId);
    if (link.resolvedVersionId !== query.versionId || link.resolvedVersionNumber === null || !link.filename) {
      throw new ApiError(409, 'DOCUMENT_ASSISTANT_VERSION_CHANGED', 'Версия связанного документа изменилась. Обновите список документов');
    }
    if (link.page !== null && query.first !== undefined && query.first !== link.page) {
      throw new ApiError(409, 'DOCUMENT_ASSISTANT_PAGE_LOCKED', 'Связь указывает на конкретную страницу PDF');
    }
    const detail = await this.reader.detail(projectId, deviceId);
    if (detail.device.dataCategory !== 'kip') {
      throw new ApiError(409, 'DOCUMENT_ASSISTANT_CATEGORY', 'Проверка полей PDF доступна для КИП');
    }
    const file = await documentStorage(this.database, this.storageRoot).download(projectId, link.documentId, query.versionId);
    if (!file.filename.toLowerCase().endsWith('.pdf')) {
      throw new ApiError(409, 'PDF_VERSION_REQUIRED', 'Выберите версию PDF');
    }
    const scan = await inspectDocumentFields(file.file, link.page ?? query.first ?? 1, link.page === null ? 25 : 1, signal);
    const response = {
      source: { documentId: link.documentId, name: link.documentName, filename: file.filename,
        versionId: query.versionId, versionNumber: link.resolvedVersionNumber, lockedPage: link.page },
      deviceUpdatedAt: detail.device.updatedAt,
    };
    if (!('candidates' in scan)) return { ...response, inspection: scan, suggestions: [] };
    const { candidates, ...inspection } = scan;
    if (link.page !== null) inspection.nextPage = null;
    return { ...response, inspection, suggestions: compareFields(candidates, detail.kip as Record<string, unknown> | null) };
  }
}
