import { QueryTypes, Sequelize, Transaction } from 'sequelize';
import { ApiError } from '../errors/ApiError';
import { deviceDocumentSchema, DeviceDocumentInput, DeviceDocumentLink, DocumentDeviceLink } from '../contracts/deviceDocuments';
import type { Page } from '../contracts/devices';

const linkRows = `SELECT l.id,l.project_id AS projectId,l.device_id AS deviceId,l.document_id AS documentId,
  l.version_id AS versionId,l.role,l.page,l.created_at AS createdAt,l.updated_at AS updatedAt,d.name AS documentName,
  v.id AS resolvedVersionId,v.version_number AS resolvedVersionNumber,v.filename,v.mime_type AS mimeType
  FROM device_document_links l
  JOIN documents d ON d.id=l.document_id AND d.project_id=l.project_id
  LEFT JOIN document_versions v ON v.document_id=l.document_id AND v.id=COALESCE(l.version_id,
    (SELECT id FROM document_versions WHERE document_id=l.document_id ORDER BY version_number DESC,id DESC LIMIT 1))
  WHERE l.project_id=:projectId AND l.device_id=:deviceId`;

export class DeviceDocuments {
  constructor(private readonly database: Sequelize) {}
  private select<T extends object>(sql: string, replacements: Record<string, unknown>, transaction: Transaction) { return this.database.query<T>(sql, { replacements, transaction, type: QueryTypes.SELECT }); }
  private async project(projectId: number, transaction: Transaction, writable = false) {
    const [project] = await this.select<{ status: string }>('SELECT status FROM projects WHERE id=:projectId', { projectId }, transaction);
    if (!project) throw new ApiError(404, 'PROJECT_NOT_FOUND', 'Проект не найден');
    if (writable && project.status === 'archived') throw new ApiError(409, 'PROJECT_ARCHIVED', 'Архивный проект доступен только для чтения');
  }
  private async device(projectId: number, deviceId: number, transaction: Transaction, writable = false) {
    await this.project(projectId, transaction, writable);
    if (!(await this.select('SELECT id FROM device_references WHERE id=:deviceId AND project_id=:projectId', { projectId, deviceId }, transaction)).length) throw new ApiError(404, 'DEVICE_NOT_FOUND', 'Устройство не найдено в выбранном проекте');
  }
  async list(projectId: number, deviceId: number, limit = 20, offset = 0): Promise<Page<DeviceDocumentLink>> {
    return this.database.transaction(async transaction => {
      await this.device(projectId, deviceId, transaction);
      const filters = { projectId, deviceId, limit, offset }, [{ total }] = await this.select<{ total: number }>('SELECT COUNT(*) AS total FROM device_document_links WHERE project_id=:projectId AND device_id=:deviceId', filters, transaction);
      const items = await this.select<DeviceDocumentLink>(linkRows + ' ORDER BY l.id DESC LIMIT :limit OFFSET :offset', filters, transaction);
      return { items, total, limit, offset };
    });
  }
  async get(projectId: number, deviceId: number, linkId: number) {
    return this.database.transaction(async transaction => {
      await this.device(projectId, deviceId, transaction);
      const [link] = await this.select<DeviceDocumentLink>(linkRows + ' AND l.id=:linkId', { projectId, deviceId, linkId }, transaction);
      if (!link) throw new ApiError(404, 'DOCUMENT_LINK_NOT_FOUND', 'Связь не найдена у выбранного устройства');
      return link;
    });
  }
  async add(projectId: number, deviceId: number, raw: DeviceDocumentInput, actorId: number) {
    const input = deviceDocumentSchema.parse(raw);
    return this.database.transaction({ type: Transaction.TYPES.IMMEDIATE }, transaction => this.addInTransaction(projectId,deviceId,input,actorId,transaction)).then(({id})=>({id}));
  }
  async addInTransaction(projectId:number,deviceId:number,raw:DeviceDocumentInput,actorId:number|null,transaction:Transaction):Promise<{id:number;created?:boolean}> {
      const input=deviceDocumentSchema.parse(raw);
      await this.device(projectId, deviceId, transaction, true);
      const filters = { projectId, deviceId, ...input };
      if (!(await this.select('SELECT id FROM documents WHERE project_id=:projectId AND id=:documentId', filters, transaction)).length) throw new ApiError(404, 'DOCUMENT_NOT_FOUND', 'Документ не найден в выбранном проекте');
      if (input.versionId !== null && !(await this.select('SELECT id FROM document_versions WHERE id=:versionId AND document_id=:documentId', filters, transaction)).length) throw new ApiError(404, 'VERSION_NOT_FOUND', 'Версия не найдена в выбранном документе');
      const [existing] = await this.select<{ id: number }>('SELECT id FROM device_document_links WHERE project_id=:projectId AND device_id=:deviceId AND document_id=:documentId AND version_id IS :versionId AND role=:role AND page IS :page', filters, transaction);
      if (existing) return existing;
      await this.database.query('INSERT INTO device_document_links(project_id,device_id,document_id,version_id,role,page,created_by,created_at,updated_at) VALUES(:projectId,:deviceId,:documentId,:versionId,:role,:page,:actorId,:stamp,:stamp)', { replacements: { ...filters, actorId, stamp: new Date().toISOString() }, transaction });
      const [id] = await this.select<{ id: number }>('SELECT last_insert_rowid() AS id', {}, transaction); return {...id,created:true};
  }
  async remove(projectId: number, deviceId: number, linkId: number) {
    return this.database.transaction({ type: Transaction.TYPES.IMMEDIATE }, async transaction => {
      await this.device(projectId, deviceId, transaction, true);
      if (!(await this.select('SELECT id FROM device_document_links WHERE project_id=:projectId AND device_id=:deviceId AND id=:linkId', { projectId, deviceId, linkId }, transaction)).length) throw new ApiError(404, 'DOCUMENT_LINK_NOT_FOUND', 'Связь не найдена у выбранного устройства');
      await this.database.query('DELETE FROM device_document_links WHERE project_id=:projectId AND device_id=:deviceId AND id=:linkId', { replacements: { projectId, deviceId, linkId }, transaction });
    });
  }
  async devices(projectId: number, documentId: number, limit = 20, offset = 0): Promise<Page<DocumentDeviceLink>> {
    return this.database.transaction(async transaction => {
      await this.project(projectId, transaction);
      const filters = { projectId, documentId, limit, offset };
      if (!(await this.select('SELECT id FROM documents WHERE project_id=:projectId AND id=:documentId', filters, transaction)).length) throw new ApiError(404, 'DOCUMENT_NOT_FOUND', 'Документ не найден в выбранном проекте');
      const [{ total }] = await this.select<{ total: number }>('SELECT COUNT(*) AS total FROM device_document_links WHERE project_id=:projectId AND document_id=:documentId', filters, transaction);
      const items = await this.select<DocumentDeviceLink>('SELECT l.id,l.device_id AS deviceId,r.posDesignation AS designation,l.role,l.version_id AS versionId,l.page FROM device_document_links l JOIN device_references r ON r.id=l.device_id AND r.project_id=l.project_id WHERE l.project_id=:projectId AND l.document_id=:documentId ORDER BY r.posDesignation,l.id LIMIT :limit OFFSET :offset', filters, transaction);
      return { items, total, limit, offset };
    });
  }
}
