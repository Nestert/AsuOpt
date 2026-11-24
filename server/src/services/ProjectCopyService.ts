import { ProjectCopyOrigins } from './ProjectCopyOrigins';
import { copyIoPlacement } from './IoPlacementCopy';
import { copyWiring } from './WiringCopy';
import fs from 'fs/promises';
import { constants } from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import { QueryTypes, Sequelize, Transaction, UniqueConstraintError } from 'sequelize';
import { CopyProjectInput, copyProjectSchema, CopyProjectResult } from '../contracts/projects';
import { templateContentSchema, type TemplateContent } from '../contracts/deviceTemplates';
import { ApiError } from '../errors/ApiError';
import { quoteIdentifier } from '../migrations/sqliteTable';
import { ensureOperationParent, fileHash, operationDirectory, storedFile } from '../storage/files';
import { DeviceAudit } from './DeviceAudit';
import { ProjectEngineeringParameters } from './ProjectEngineeringParameters';
import { ProjectControlLoops } from './ProjectControlLoops';
import { ProjectAccess } from './ProjectAccess';
import { ensureProjectCodeAvailable } from './projectCodes';

type Row = Record<string, unknown> & { id: number };
export class ProjectCopyService {
  private recovery?: Promise<void>;
  private readonly access: ProjectAccess;
  private tail: Promise<unknown> = Promise.resolve();
  constructor(private readonly database: Sequelize, private readonly storageRoot: string) { this.access = new ProjectAccess(database); }
  private select<T extends object>(sql: string, replacements: Record<string, unknown> = {}, transaction?: Transaction) {
    return this.database.query<T>(sql, { replacements, transaction, type: QueryTypes.SELECT });
  }
  private async ready(transaction?: Transaction) {
    const tables = await this.select("SELECT name FROM sqlite_master WHERE name='schema_migrations' AND type='table'", {}, transaction);
    const versions = tables.length ? await this.select('SELECT version FROM schema_migrations WHERE version=8', {}, transaction) : [];
    if (!versions.length) throw new ApiError(503, 'MIGRATION_REQUIRED', 'Для полного копирования требуется миграция 008');
  }
  /** Run once, before this instance can create a new staging operation. The
   * committed state is in the same transaction as the copied records. */
  recover(): Promise<void> {
    this.recovery ??= (async () => {
      await this.ready(); await ensureOperationParent(this.storageRoot);
      await this.database.transaction({ type: Transaction.TYPES.IMMEDIATE }, async (transaction) => {
        const operations = await this.select<{ id: string; relative_path: string }>("SELECT id,relative_path FROM storage_operations WHERE kind='project_copy' AND state='staged'", {}, transaction);
        for (const operation of operations) {
          await fs.rm(operationDirectory(this.storageRoot, operation.relative_path), { recursive: true, force: true });
          await this.database.query("UPDATE storage_operations SET state='discarded',updated_at=:timestamp WHERE id=:id AND state='staged'", { replacements: { id: operation.id, timestamp: new Date().toISOString() }, transaction });
        }
      });
    })();
    this.recovery.catch(() => { this.recovery = undefined; });
    return this.recovery;
  }
  private async insert(table: string, input: Record<string, unknown>, transaction: Transaction): Promise<number> {
    const keys = Object.keys(input);
    await this.database.query(`INSERT INTO ${quoteIdentifier(table)}(${keys.map(quoteIdentifier).join(',')}) VALUES(${keys.map((_,index) => `:v${index}`).join(',')})`, { replacements: Object.fromEntries(keys.map((key,index) => [`v${index}`, input[key]])), transaction });
    const [row] = await this.select<{ id: number }>('SELECT last_insert_rowid() AS id', {}, transaction); return row.id;
  }
  private clone(row: Row, overrides: Record<string, unknown>): Record<string, unknown> {
    const copy = { ...row, ...overrides }; delete copy.id; return copy;
  }
  copy(sourceProjectId: number, input: CopyProjectInput, userId: number, requireTemplate = false): Promise<CopyProjectResult> {
    input = copyProjectSchema.parse(input);
    const operation = this.tail.catch(() => undefined).then(() => this.performCopy(sourceProjectId, input, userId, requireTemplate));
    this.tail = operation; return operation;
  }
  private async performCopy(sourceProjectId: number, input: CopyProjectInput, userId: number, requireTemplate: boolean) {
    await this.access.require(sourceProjectId, userId, 'edit');
    await this.recover();
    const operationId = randomUUID(), relative = `copies/${operationId}`;
    const directory = operationDirectory(this.storageRoot, relative), timestamp = new Date().toISOString();
    await this.database.query("INSERT INTO storage_operations(id,kind,state,relative_path,created_at,updated_at) VALUES(:id,'project_copy','staged',:relative,:timestamp,:timestamp)", { replacements: { id: operationId, relative, timestamp } });
    try {
      return await this.database.transaction({ type: Transaction.TYPES.IMMEDIATE }, async (transaction) => {
        await this.ready(transaction);
        await this.access.require(sourceProjectId, userId, 'edit', transaction);
        const [operation] = await this.select<{ state: string }>('SELECT state FROM storage_operations WHERE id=:id', { id: operationId }, transaction);
        if (operation?.state !== 'staged') throw new ApiError(409, 'PROJECT_COPY_INTERRUPTED', 'Копирование было отменено восстановлением. Повторите запрос');
        const [source] = await this.select<Row>('SELECT * FROM projects WHERE id=:id', { id: sourceProjectId }, transaction);
        if (!source) throw new ApiError(404, 'PROJECT_NOT_FOUND', 'Исходный проект не найден');
        if (requireTemplate && source.status !== 'template') throw new ApiError(400, 'PROJECT_NOT_TEMPLATE', 'Выбранный проект не является шаблоном');
        await ensureProjectCodeAvailable(this.database, input.code, transaction);
        const targetId = await this.insert('projects', this.clone(source, { name: input.name, code: input.code, description: input.description === undefined ? source.description : input.description, status: 'active', created_by: userId, created_at: timestamp, updated_at: timestamp }), transaction);
        await this.access.grantOwner(targetId, userId, transaction);
        const devices = await this.select<Row>('SELECT * FROM device_references WHERE project_id=:projectId ORDER BY id', { projectId: sourceProjectId }, transaction);
        const deviceIds = new Map<number,number>();
        for (const device of devices) deviceIds.set(device.id, await this.insert('device_references', this.clone(device, { project_id: targetId, parentDeviceReferenceId: null }), transaction));
        for (const device of devices) {
          if (device.parentDeviceReferenceId !== null && device.parentDeviceReferenceId !== undefined) {
            const parent = deviceIds.get(Number(device.parentDeviceReferenceId));
            if (!parent) throw new ApiError(409, 'PROJECT_COPY_INVALID_PARENT', 'Родитель устройства не принадлежит исходному проекту');
            await this.database.query('UPDATE device_references SET parentDeviceReferenceId=:parent WHERE id=:id', { replacements: { parent, id: deviceIds.get(device.id) }, transaction });
          }
        }
        for (const table of ['kips','zras','device_signals']) {
          const rows = await this.select<Row>(`SELECT p.* FROM ${table} p JOIN device_references r ON r.id=p.deviceReferenceId WHERE r.project_id=:projectId ORDER BY p.id`, { projectId: sourceProjectId }, transaction);
          for (const row of rows) {
            const overrides: Record<string, unknown> = { deviceReferenceId: deviceIds.get(Number(row.deviceReferenceId)) };
            if ('project_id' in row) overrides.project_id = targetId;
            if (table === 'device_signals') overrides.deviceId = null;
            await this.insert(table, this.clone(row, overrides), transaction);
          }
        }
        const exclusions = await this.select<{ deviceReferenceId: number; signalId: number }>('SELECT o.* FROM device_signal_overrides o JOIN device_references r ON r.id=o.deviceReferenceId WHERE r.project_id=:projectId', { projectId: sourceProjectId }, transaction);
        for (const exclusion of exclusions) await this.database.query('INSERT INTO device_signal_overrides(deviceReferenceId,signalId) VALUES(:deviceId,:signalId)', { replacements: { deviceId: deviceIds.get(exclusion.deviceReferenceId), signalId: exclusion.signalId }, transaction });
        const tables = await this.select<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table'", {}, transaction);
        const names = new Set(tables.map((table) => table.name));
        if (names.has('project_origin_groups')) await new ProjectCopyOrigins(this.database).record(sourceProjectId, targetId, deviceIds, transaction);
        const instanceIds=new Map<string,string>();
        if(names.has('signal_instances'))for(const row of await this.select<Record<string,unknown>>('SELECT * FROM signal_instances WHERE project_id=:projectId ORDER BY id',{projectId:sourceProjectId},transaction)) {
          const deviceId=deviceIds.get(Number(row.device_id));
          if(deviceId===undefined)throw new ApiError(409,'PROJECT_COPY_INVALID_SIGNAL','Экземпляр сигнала не принадлежит исходному проекту');
          const instanceId=randomUUID();instanceIds.set(String(row.id),instanceId);
          await this.insert('signal_instances',{...row,id:instanceId,project_id:targetId,device_id:deviceId,review:'unchecked',reviewed_by:null,reviewed_at:null,created_by:userId,created_at:timestamp,updated_at:timestamp},transaction);
        }
        if (names.has('engineering_parameter_revisions')) {
          await new ProjectEngineeringParameters(this.database).copyLatest(sourceProjectId, targetId, deviceIds, instanceIds, userId, timestamp, transaction);
        }
        const ioIds=names.has('io_assignments')?await copyIoPlacement(this.database,sourceProjectId,targetId,instanceIds,userId,timestamp,transaction):new Map<string,Map<string,string>>();
        for (const table of ['device_type_signals','signal_generation_profiles']) if (names.has(table)) {
          const rows = await this.select<Row>(`SELECT * FROM ${table} WHERE project_id=:projectId`, { projectId: sourceProjectId }, transaction);
          for (const row of rows) await this.insert(table, this.clone(row, { project_id: targetId }), transaction);
        }
        if(names.has('import_profiles'))for(const profile of await this.select<Row>('SELECT * FROM import_profiles WHERE project_id=:projectId ORDER BY id',{projectId:sourceProjectId},transaction))await this.insert('import_profiles',this.clone(profile,{project_id:targetId,created_by:userId,created_at:timestamp,updated_at:timestamp}),transaction);
        let versionsCopied = 0;
        const documentIds=new Map<number,number>(), versionIds=new Map<number,number>(),documentLinkIds=new Map<number,number>();
        const documents = names.has('documents') ? await this.select<Row>('SELECT * FROM documents WHERE project_id=:projectId ORDER BY id', { projectId: sourceProjectId }, transaction) : [];
        for (const document of documents) {
          const newId = await this.insert('documents', this.clone(document, { project_id: targetId }), transaction);
          documentIds.set(document.id,newId);
          const versions = await this.select<Row>('SELECT * FROM document_versions WHERE document_id=:documentId ORDER BY version_number,id', { documentId: document.id }, transaction);
          for (const version of versions) {
            const sourceFile = await storedFile(this.storageRoot, String(version.storage_path));
            const extension = path.extname(sourceFile).toLowerCase().replace(/[^.a-z0-9]/g,'').slice(0,12);
            const relativeFile = `${relative}/${newId}/version-${version.id}${extension}`;
            const destination = path.join(this.storageRoot, relativeFile);
            await fs.mkdir(path.dirname(destination), { recursive: true });
            await fs.copyFile(sourceFile, destination, constants.COPYFILE_EXCL);
            const [originalHash, copiedHash] = await Promise.all([fileHash(sourceFile), fileHash(destination)]);
            if (originalHash !== copiedHash) throw new ApiError(409, 'DOCUMENT_FILE_CHANGED', 'Файл документа изменился во время копирования');
            if (version.sha256 !== null && version.sha256 !== undefined && version.sha256 !== originalHash) throw new ApiError(409, 'DOCUMENT_FILE_CHANGED', 'Файл версии не совпадает с сохранённой контрольной суммой');
            const stats = await fs.stat(destination);
            if (version.file_size !== null && version.file_size !== undefined && Number(version.file_size) !== stats.size) throw new ApiError(409, 'DOCUMENT_FILE_SIZE_MISMATCH', 'Размер файла документа не совпадает с записью версии');
            versionIds.set(version.id,await this.insert('document_versions', this.clone(version, { document_id: newId, storage_path: `uploads/${relativeFile}`, file_size: stats.size }), transaction));
            versionsCopied++;
          }
        }
        if (names.has('control_loops')) {
          await new ProjectControlLoops(this.database).copyLatest(sourceProjectId, targetId,
            { devices: deviceIds, signals: instanceIds, documentVersions: versionIds }, userId, timestamp, transaction);
        }
        if (names.has('device_document_links')) {
          const links=await this.select<Row>('SELECT * FROM device_document_links WHERE project_id=:projectId ORDER BY id',{projectId:sourceProjectId},transaction);
          for(const link of links) {
            const deviceId=deviceIds.get(Number(link.device_id)), documentId=documentIds.get(Number(link.document_id)), versionId=link.version_id===null?null:versionIds.get(Number(link.version_id));
            if(deviceId===undefined||documentId===undefined||versionId===undefined)throw new ApiError(409,'PROJECT_COPY_INVALID_LINK','Связь документа не принадлежит исходному проекту');
            documentLinkIds.set(link.id,await this.insert('device_document_links',this.clone(link,{project_id:targetId,device_id:deviceId,document_id:documentId,version_id:versionId,created_by:userId,created_at:timestamp,updated_at:timestamp}),transaction));
          }
        }
        if(names.has('device_templates')) {
          const templateIds=new Map<number,number>(),templateVersionIds=new Map<number,number>();
          const remapContent=(raw:TemplateContent):TemplateContent=>{
            const content=templateContentSchema.parse(raw);
            return {...content,documents:content.documents.map(link=>{
              const documentId=documentIds.get(link.documentId),versionId=link.versionId===null?null:versionIds.get(link.versionId);
              if(documentId===undefined||versionId===undefined)throw new ApiError(409,'PROJECT_COPY_INVALID_TEMPLATE','Документ шаблона не принадлежит исходному проекту');
              return {...link,documentId,versionId};
            })};
          };
          for(const template of await this.select<Row>('SELECT * FROM device_templates WHERE project_id=:projectId ORDER BY id',{projectId:sourceProjectId},transaction))templateIds.set(template.id,await this.insert('device_templates',this.clone(template,{project_id:targetId,created_by:userId,created_at:timestamp,updated_at:timestamp}),transaction));
          for(const version of await this.select<Row>('SELECT * FROM device_template_versions WHERE project_id=:projectId ORDER BY id',{projectId:sourceProjectId},transaction))templateVersionIds.set(version.id,await this.insert('device_template_versions',this.clone(version,{project_id:targetId,template_id:templateIds.get(Number(version.template_id)),content_json:JSON.stringify(remapContent(JSON.parse(String(version.content_json)))),created_by:userId,created_at:timestamp}),transaction));
          const templateSignals=await this.select<Record<string,unknown>>('SELECT r.* FROM device_template_signal_refs r JOIN device_template_versions v ON v.id=r.version_id WHERE v.project_id=:projectId',{projectId:sourceProjectId},transaction);
          for(const signal of templateSignals)await this.insert('device_template_signal_refs',{version_id:templateVersionIds.get(Number(signal.version_id)),signal_id:signal.signal_id},transaction);
          for(const link of await this.select<Row>('SELECT * FROM device_template_document_refs WHERE project_id=:projectId ORDER BY id',{projectId:sourceProjectId},transaction))await this.insert('device_template_document_refs',this.clone(link,{project_id:targetId,version_id:templateVersionIds.get(Number(link.version_id)),document_id:documentIds.get(Number(link.document_id)),document_version_id:link.document_version_id===null?null:versionIds.get(Number(link.document_version_id))}),transaction);
          const bindings=await this.select<Record<string,unknown>>('SELECT * FROM device_template_bindings WHERE project_id=:projectId ORDER BY device_id',{projectId:sourceProjectId},transaction);
          for(const binding of bindings) {
            const applied=JSON.parse(String(binding.applied_json)),owned=JSON.parse(String(binding.document_links_json)) as Array<{id:number;input:import('../contracts/deviceDocuments').DeviceDocumentInput}>;
            await this.insert('device_template_bindings',{...binding,project_id:targetId,device_id:deviceIds.get(Number(binding.device_id)),version_id:templateVersionIds.get(Number(binding.version_id)),applied_json:JSON.stringify({...applied,content:remapContent(applied.content)}),document_links_json:JSON.stringify(owned.filter(link=>documentLinkIds.has(link.id)).map(link=>({id:documentLinkIds.get(link.id),input:{...link.input,documentId:documentIds.get(link.input.documentId),versionId:link.input.versionId===null?null:versionIds.get(link.input.versionId)}}))),updated_at:timestamp},transaction);
          }
          const [policy]=await this.select<{rules_json:string}>('SELECT rules_json FROM project_signal_rule_policies WHERE project_id=:projectId',{projectId:sourceProjectId},transaction);
          if(policy)await this.database.query('INSERT INTO project_signal_rule_policies(project_id,rules_json,updated_by,updated_at) VALUES(:projectId,:rules,:userId,:timestamp)',{replacements:{projectId:targetId,rules:policy.rules_json,userId,timestamp},transaction});
          for(const ref of await this.select<{signal_id:number}>('SELECT signal_id FROM project_signal_rule_refs WHERE project_id=:projectId',{projectId:sourceProjectId},transaction))await this.insert('project_signal_rule_refs',{project_id:targetId,signal_id:ref.signal_id},transaction);
          for(const binding of await this.select<Record<string,unknown>>('SELECT * FROM project_signal_rule_bindings WHERE project_id=:projectId',{projectId:sourceProjectId},transaction))await this.insert('project_signal_rule_bindings',{...binding,project_id:targetId,device_id:deviceIds.get(Number(binding.device_id)),updated_at:timestamp},transaction);
        }
        if(names.has('project_quality_policies')) {
          const [policy]=await this.select<{rules_json:string}>('SELECT rules_json FROM project_quality_policies WHERE project_id=:projectId',{projectId:sourceProjectId},transaction);
          if(policy)await this.database.query('INSERT INTO project_quality_policies(project_id,rules_json,updated_by,updated_at) VALUES(:projectId,:rules,:userId,:timestamp)',{replacements:{projectId:targetId,rules:policy.rules_json,userId,timestamp},transaction});
          const qualityExclusions=await this.select<{device_id:number;rule_id:string;reason:string}>('SELECT * FROM project_quality_exclusions WHERE project_id=:projectId',{projectId:sourceProjectId},transaction);
          for(const exclusion of qualityExclusions)await this.database.query('INSERT INTO project_quality_exclusions(project_id,device_id,rule_id,reason,created_by,created_at) VALUES(:projectId,:deviceId,:ruleId,:reason,:userId,:timestamp)',{replacements:{projectId:targetId,deviceId:deviceIds.get(exclusion.device_id),ruleId:exclusion.rule_id,reason:exclusion.reason,userId,timestamp},transaction});
        }
        if(names.has('wire_cables'))await copyWiring(this.database,sourceProjectId,targetId,{devices:deviceIds,instances:instanceIds,io:ioIds},userId,timestamp,transaction);
        const audit=new DeviceAudit(this.database);
        for(const id of deviceIds.values())await audit.record(targetId,id,null,'create',{actorId:userId,operationId,source:'project-copy'},transaction);
        await this.database.query('UPDATE signals SET totalCount=COALESCE((SELECT SUM(a.count) FROM device_signals a WHERE a.signalId=signals.id),0) WHERE id IN (SELECT signalId FROM device_signals WHERE project_id=:projectId)', { replacements: { projectId: targetId }, transaction });
        await this.database.query("UPDATE storage_operations SET state='committed',result_project_id=:projectId,updated_at=:timestamp WHERE id=:id", { replacements: { projectId: targetId, id: operationId, timestamp: new Date().toISOString() }, transaction });
        return { projectId: targetId, operationId, devices: devices.length, documents: documents.length, versions: versionsCopied,
          project: { id: targetId, name: input.name, code: input.code, description: (input.description === undefined ? source.description : input.description) as string | null,
            status: 'active' as const, settings: source.settings as string | null, createdBy: userId, createdAt: timestamp, updatedAt: timestamp, deviceCount: devices.length } };
      });
    } catch (error) {
      const [state] = await this.select<{ state: string; result_project_id: number | null }>('SELECT state,result_project_id FROM storage_operations WHERE id=:id', { id: operationId });
      // A commit acknowledgement may fail after SQLite persisted the commit.
      // Keep files in that case; cleanup is only valid for an uncommitted operation.
      if (state?.state === 'staged') {
        await fs.rm(directory, { recursive: true, force: true });
        await this.database.query("UPDATE storage_operations SET state='discarded',updated_at=:timestamp WHERE id=:id AND state='staged'", { replacements: { id: operationId, timestamp: new Date().toISOString() } });
      }
      if (error instanceof UniqueConstraintError && /projects\.code/.test(error.original?.message ?? '')) throw new ApiError(409, 'PROJECT_CODE_DUPLICATE', 'Код проекта уже используется', undefined, { code: ['Код должен быть уникальным'] });
      throw error;
    }
  }
}
