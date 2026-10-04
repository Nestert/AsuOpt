import fs from 'fs/promises';
import path from 'path';
import { createHash, randomUUID } from 'crypto';
import { QueryTypes, Sequelize, Transaction } from 'sequelize';
import { ApiError } from '../errors/ApiError';
import { CreateDocumentInput, DocumentDto, DocumentListInput, DocumentVersionDto, DocumentVersionInput, UpdateDocumentInput } from '../contracts/documents';
import { defaultStorageRoot } from '../storage/config';
import { ensureOperationParent, fileHash, operationDirectory, storedFile } from '../storage/files';
import { documentComparisons } from './DocumentComparisons';

type DocumentRow = { id:number; project_id:number; name:string; description:string|null; created_by:number|null; created_at:string|null; updated_at:string|null };
type VersionRow = { id:number; document_id:number; version_number:number; filename:string; storage_path:string; mime_type?:string|null; file_size:number|null; change_comment:string|null; uploaded_by:number|null; created_at:string|null; sha256:string|null; comparison_id?:number|null; comparison_status?:string|null };
type Operation = { id:string; kind:string; state:string; relative_path:string; payload:string|null };
export type UploadedDocument = { originalname:string; mimetype:string; buffer:Buffer };
const versionDto = (row:VersionRow):DocumentVersionDto => ({ id:row.id, documentId:row.document_id, versionNumber:row.version_number, filename:row.filename, mimeType:row.mime_type??null, fileSize:row.file_size, changeComment:row.change_comment, uploadedBy:row.uploaded_by, createdAt:row.created_at, comparisonId:row.comparison_id??null, comparisonStatus:row.comparison_status??null });
const versionSelect = `SELECT v.*,c.id AS comparison_id,c.status AS comparison_status FROM document_versions v LEFT JOIN document_comparisons c ON c.id=(SELECT MAX(id) FROM document_comparisons WHERE document_id=v.document_id AND target_version_id=v.id)`;
const stampAfter = (previous:string|null) => new Date(Math.max(Date.now(), (Date.parse(previous??'')||0)+1)).toISOString();
function filename(original:string):string {
  // Multer decodes multipart headers as Latin-1. Preserve already decoded Unicode.
  if (![...original].some(char=>char.charCodeAt(0)>255)) {
    const decoded=Buffer.from(original,'latin1').toString('utf8');
    if (!decoded.includes('\uFFFD')) original=decoded;
  }
  const result=original.replace(/\\/g,'/').split('/').pop()?.trim();
  if (!result || result.length>255 || [...result].some(char=>char.charCodeAt(0)<32 || char.charCodeAt(0)===127)) throw new ApiError(400,'DOCUMENT_FILENAME_INVALID','Проверьте имя файла');
  return result;
}

/** A staged upload owns one UUID directory. The commit marker is written with
 * the version and comparison job. Deletions commit a file manifest first and
 * remove only files which no remaining version references. */
export class DocumentStorage {
  private recovery?:Promise<void>;
  private tail:Promise<unknown>=Promise.resolve();
  readonly comparisons;
  constructor(private readonly database:Sequelize,readonly storageRoot=defaultStorageRoot) { this.comparisons=documentComparisons(database,storageRoot); }
  private select<T extends object>(sql:string,replacements:Record<string,unknown>={},transaction?:Transaction) { return this.database.query<T>(sql,{replacements,transaction,type:QueryTypes.SELECT}); }
  private write(sql:string,replacements:Record<string,unknown>,transaction?:Transaction) { return this.database.query(sql,{replacements,transaction}); }
  private async ready(transaction?:Transaction) {
    const tables=await this.select("SELECT name FROM sqlite_master WHERE name='schema_migrations' AND type='table'",{},transaction);
    if (!tables.length || !(await this.select('SELECT version FROM schema_migrations WHERE version=10',{},transaction)).length) throw new ApiError(503,'MIGRATION_REQUIRED','Для работы с документами требуется миграция 010');
  }
  private async project(projectId:number,write=false,transaction?:Transaction) {
    await this.ready(transaction);
    const [project]=await this.select<{status:string}>('SELECT status FROM projects WHERE id=:projectId',{projectId},transaction);
    if (!project) throw new ApiError(404,'PROJECT_NOT_FOUND','Проект не найден');
    if (write && project.status==='archived') throw new ApiError(409,'PROJECT_ARCHIVED','Архивный проект доступен только для чтения');
  }
  private async document(projectId:number,documentId:number,write=false,transaction?:Transaction) {
    await this.project(projectId,write,transaction);
    const [row]=await this.select<DocumentRow>('SELECT * FROM documents WHERE id=:documentId AND project_id=:projectId',{projectId,documentId},transaction);
    if (!row) throw new ApiError(404,'DOCUMENT_NOT_FOUND','Документ не найден в выбранном проекте');
    return row;
  }
  private checkVersion(row:DocumentRow,expected:string|null) {
    if (row.updated_at!==expected) throw new ApiError(409,'DOCUMENT_VERSION_CONFLICT','Документ изменился. Обновите данные перед сохранением',undefined,{expectedUpdatedAt:['Загрузите актуальную версию документа']});
  }
  private async dto(row:DocumentRow,transaction:Transaction):Promise<DocumentDto> {
    const [{total}]=await this.select<{total:number}>('SELECT COUNT(*) AS total FROM document_versions WHERE document_id=:id',{id:row.id},transaction);
    const [latest]=await this.select<VersionRow>(`${versionSelect} WHERE v.document_id=:id ORDER BY v.version_number DESC LIMIT 1`,{id:row.id},transaction);
    const linksAvailable=(await this.select("SELECT name FROM sqlite_master WHERE type='table' AND name='device_document_links'",{},transaction)).length>0;
    const [linked]=linksAvailable?await this.select<{total:number}>('SELECT COUNT(*) AS total FROM device_document_links WHERE project_id=:projectId AND document_id=:documentId',{projectId:row.project_id,documentId:row.id},transaction):[];
    return {...(linked?{deviceLinkCount:linked.total}:{}),id:row.id,projectId:row.project_id,name:row.name,description:row.description,createdBy:row.created_by,createdAt:row.created_at,updatedAt:row.updated_at,versionCount:total,latestVersion:latest?versionDto(latest):null};
  }
  async list(projectId:number,input:DocumentListInput) {
    return this.database.transaction(async transaction=>{
      await this.project(projectId,false,transaction);
      const replacements={projectId,q:input.q.toLocaleLowerCase('ru-RU'),limit:input.limit,offset:input.offset};
      const filter="project_id=:projectId AND (:q='' OR instr(search_text,:q)>0)";
      const [{total}]=await this.select<{total:number}>(`SELECT COUNT(*) AS total FROM documents WHERE ${filter}`,replacements,transaction);
      const rows=await this.select<DocumentRow>(`SELECT * FROM documents WHERE ${filter} ORDER BY julianday(updated_at) DESC,id DESC LIMIT :limit OFFSET :offset`,replacements,transaction);
      const items:DocumentDto[]=[];for (const row of rows) items.push(await this.dto(row,transaction));
      return {items,total,limit:input.limit,offset:input.offset};
    });
  }
  async detail(projectId:number,documentId:number) { return this.database.transaction(async transaction=>this.dto(await this.document(projectId,documentId,false,transaction),transaction)); }
  async versions(projectId:number,documentId:number,input:DocumentListInput) {
    return this.database.transaction(async transaction=>{
      await this.document(projectId,documentId,false,transaction);
      const replacements={documentId,q:input.q,limit:input.limit,offset:input.offset};
      const filter="v.document_id=:documentId AND (:q='' OR instr(lower(v.filename),lower(:q))>0 OR instr(lower(COALESCE(v.change_comment,'')),lower(:q))>0)";
      const [{total}]=await this.select<{total:number}>(`SELECT COUNT(*) AS total FROM document_versions v WHERE ${filter}`,replacements,transaction);
      const rows=await this.select<VersionRow>(`${versionSelect} WHERE ${filter} ORDER BY v.version_number DESC LIMIT :limit OFFSET :offset`,replacements,transaction);
      return {items:rows.map(versionDto),total,limit:input.limit,offset:input.offset};
    });
  }
  async download(projectId:number,documentId:number,versionId:number) {
    await this.document(projectId,documentId);
    const [row]=await this.select<VersionRow>('SELECT * FROM document_versions WHERE id=:versionId AND document_id=:documentId',{versionId,documentId});
    if (!row) throw new ApiError(404,'VERSION_NOT_FOUND','Версия не найдена в документе');
    const file=await storedFile(this.storageRoot,row.storage_path),stat=await fs.stat(file);
    if ((row.file_size!==null && stat.size!==row.file_size) || (row.sha256 && await fileHash(file)!==row.sha256)) throw new ApiError(409,'DOCUMENT_FILE_CHANGED','Файл версии не совпадает с сохранёнными данными');
    return {file,filename:filename(row.filename)};
  }
  private serial<T>(action:()=>Promise<T>):Promise<T> {
    const operation=this.tail.catch(()=>undefined).then(action);this.tail=operation;return operation;
  }
  recover():Promise<void> {
    this.recovery??=(async()=>{
      await this.ready();await ensureOperationParent(this.storageRoot,'document-files');
      await this.database.transaction({type:Transaction.TYPES.IMMEDIATE},async transaction=>{
        const rows=await this.select<Operation>("SELECT * FROM storage_operations WHERE kind='document_upload' AND state='staged'",{},transaction);
        for (const operation of rows) {
          const [references]=await this.select<{total:number}>("SELECT COUNT(*) AS total FROM document_versions WHERE storage_path LIKE :prefix",{prefix:`uploads/${operation.relative_path}/%`},transaction);
          if (references.total) throw new ApiError(409,'DOCUMENT_STORAGE_INVALID','Незавершённая загрузка связана с сохранённой версией');
          await fs.rm(operationDirectory(this.storageRoot,operation.relative_path,'document-files'),{recursive:true,force:true});
          await this.write("UPDATE storage_operations SET state='discarded',updated_at=:stamp WHERE id=:id AND state='staged'",{id:operation.id,stamp:new Date().toISOString()},transaction);
        }
      });
      await this.flushDeletions();
    })();
    this.recovery.catch(()=>{this.recovery=undefined;});return this.recovery;
  }
  async flushDeletions() {
    await this.ready();
    await this.database.transaction({type:Transaction.TYPES.IMMEDIATE},async transaction=>{
      const rows=await this.select<Operation>("SELECT * FROM storage_operations WHERE kind IN ('document_delete','project_delete') AND state='committed'",{},transaction);
      const pointer=(storedPath:string)=>{const relative=storedPath.replace(/\\/g,'/');return relative.startsWith('uploads/')?path.resolve(this.storageRoot,relative.slice('uploads/'.length)):null;};
      const remaining=await this.select<{storage_path:string}>('SELECT storage_path FROM document_versions',{},transaction);
      const referenced=new Set(remaining.map(row=>pointer(row.storage_path)).filter((value):value is string=>value!==null));
      for (const operation of rows) {
        const manifest=JSON.parse(operation.payload??'null') as {files?:unknown};
        if (!manifest || !Array.isArray(manifest.files) || manifest.files.some(file=>typeof file!=='string')) throw new Error('Invalid document deletion manifest');
        for (const storedPath of manifest.files as string[]) {
          // Historic Windows separators and redundant slashes can name the same file.
          const target=pointer(storedPath);if (target!==null&&referenced.has(target)) continue;
          try { await fs.unlink(await storedFile(this.storageRoot,storedPath)); }
          catch(error) { if (!(error instanceof ApiError && error.code==='DOCUMENT_FILE_MISSING')) throw error; }
        }
        await this.write("UPDATE storage_operations SET state='cleaned',updated_at=:stamp WHERE id=:id",{id:operation.id,stamp:new Date().toISOString()},transaction);
      }
    });
  }
  create(projectId:number,input:CreateDocumentInput,file:UploadedDocument,userId:number) { return this.serial(()=>this.upload(projectId,null,input,file,userId)); }
  addVersion(projectId:number,documentId:number,input:DocumentVersionInput,file:UploadedDocument,userId:number) { return this.serial(()=>this.upload(projectId,documentId,input,file,userId)); }
  private async upload(projectId:number,documentId:number|null,input:CreateDocumentInput|DocumentVersionInput,file:UploadedDocument,userId:number) {
    await this.recover();await this.project(projectId,true);
    if (!file || !Buffer.isBuffer(file.buffer) || !file.buffer.length) throw new ApiError(400,'DOCUMENT_FILE_REQUIRED','Выберите непустой файл');
    if (file.buffer.length>50*1024*1024) throw new ApiError(413,'DOCUMENT_FILE_TOO_LARGE','Размер файла превышает 50 МБ');
    const original=filename(file.originalname),sha256=createHash('sha256').update(file.buffer).digest('hex');
    const fingerprint=createHash('sha256').update(JSON.stringify({projectId,documentId,userId,input:{...input,requestKey:undefined},filename:original,mimetype:file.mimetype,sha256})).digest('hex');
    const id=input.requestKey??randomUUID(),relative=`document-files/${id}`,directory=operationDirectory(this.storageRoot,relative,'document-files');
    const [previous]=await this.select<Operation>('SELECT * FROM storage_operations WHERE id=:id',{id});
    if (previous) {
      const payload=JSON.parse(previous.payload??'null') as {fingerprint?:string;documentId:number;versionId:number;comparisonId:number|null};
      if (previous.kind!=='document_upload' || payload?.fingerprint!==fingerprint) throw new ApiError(409,'UPLOAD_KEY_CONFLICT','Ключ загрузки уже использован для другого файла или запроса');
      if (previous.state==='committed') return this.uploadResult(projectId,payload.documentId,payload.versionId,payload.comparisonId,id);
      if (previous.state!=='discarded') throw new ApiError(409,'UPLOAD_IN_PROGRESS','Загрузка ещё выполняется');
    }
    const stamp=new Date().toISOString();
    if (previous) await this.write("UPDATE storage_operations SET state='staged',updated_at=:stamp WHERE id=:id",{id,stamp});
    else await this.write("INSERT INTO storage_operations(id,kind,state,relative_path,created_at,updated_at,payload) VALUES(:id,'document_upload','staged',:relative,:stamp,:stamp,:payload)",{id,relative,stamp,payload:JSON.stringify({fingerprint})});
    try {
      await fs.mkdir(directory);
      const extension=path.extname(original).toLowerCase().replace(/[^.a-z0-9]/g,'').slice(0,12),relativeFile=`${relative}/file${extension}`;
      const handle=await fs.open(path.join(this.storageRoot,relativeFile),'wx');
      try { await handle.writeFile(file.buffer);await handle.sync(); } finally { await handle.close(); }
      for (const folder of [directory,path.dirname(directory)]) {
        const entry=await fs.open(folder,'r');try { await entry.sync(); } finally { await entry.close(); }
      }
      const result=await this.database.transaction({type:Transaction.TYPES.IMMEDIATE},async transaction=>{
        await this.project(projectId,true,transaction);
        const [operation]=await this.select<Operation>('SELECT * FROM storage_operations WHERE id=:id',{id},transaction);
        if (operation.state!=='staged') throw new ApiError(409,'UPLOAD_INTERRUPTED','Загрузка была прервана. Повторите запрос');
        let docId=documentId,previousVersion:VersionRow|undefined;
        let updated=stamp;
        if (docId===null) {
          const metadata=input as CreateDocumentInput;
          await this.write('INSERT INTO documents(project_id,name,description,created_by,created_at,updated_at,search_text) VALUES(:projectId,:name,:description,:userId,:stamp,:stamp,:search)',{projectId,name:metadata.name,description:metadata.description,userId,stamp,search:`${metadata.name}\n${metadata.description??''}`.toLocaleLowerCase('ru-RU')},transaction);
          const [row]=await this.select<{id:number}>('SELECT last_insert_rowid() AS id',{},transaction);docId=row.id;
        } else {
          const row=await this.document(projectId,docId,true,transaction);this.checkVersion(row,(input as DocumentVersionInput).expectedUpdatedAt);updated=stampAfter(row.updated_at);
          [previousVersion]=await this.select<VersionRow>('SELECT * FROM document_versions WHERE document_id=:id ORDER BY version_number DESC LIMIT 1',{id:docId},transaction);
        }
        const number=previousVersion?previousVersion.version_number+1:1;
        if (!Number.isSafeInteger(number) || number<1) throw new ApiError(409,'DOCUMENT_VERSION_NUMBER_INVALID','Невозможно создать следующий номер версии');
        await this.write('INSERT INTO document_versions(document_id,version_number,filename,storage_path,mime_type,file_size,change_comment,uploaded_by,created_at,sha256) VALUES(:docId,:number,:original,:storedPath,:mime,:size,:comment,:userId,:stamp,:sha256)',{docId,number,original,storedPath:`uploads/${relativeFile}`,mime:file.mimetype.slice(0,100),size:file.buffer.length,comment:input.changeComment,userId,stamp,sha256},transaction);
        const [version]=await this.select<{id:number}>('SELECT last_insert_rowid() AS id',{},transaction);
        await this.write('UPDATE documents SET updated_at=:updated WHERE id=:docId',{docId,updated},transaction);
        let comparisonId:number|null=null;
        if (previousVersion && (input as DocumentVersionInput).compareWithPrevious) comparisonId=(await this.comparisons.enqueue(projectId,docId,previousVersion.id,version.id,undefined,transaction,userId)).id;
        await this.write("UPDATE storage_operations SET state='committed',result_project_id=:projectId,payload=:payload,updated_at=:stamp WHERE id=:id",{id,projectId,stamp:updated,payload:JSON.stringify({fingerprint,documentId:docId,versionId:version.id,comparisonId})},transaction);
        return {docId,versionId:version.id,comparisonId};
      });
      this.comparisons.queue.wake();return await this.uploadResult(projectId,result.docId,result.versionId,result.comparisonId,id);
    } catch(error) {
      const [operation]=await this.select<Operation>('SELECT * FROM storage_operations WHERE id=:id',{id});
      // Never remove files after a committed SQLite transaction, even when the
      // acknowledgement or the subsequent response read failed.
      if (operation?.state==='staged') {
        await fs.rm(directory,{recursive:true,force:true});
        await this.write("UPDATE storage_operations SET state='discarded',updated_at=:stamp WHERE id=:id AND state='staged'",{id,stamp:new Date().toISOString()});
      }
      throw error;
    }
  }
  private async uploadResult(projectId:number,documentId:number,versionId:number,comparisonId:number|null,operationId:string) {
    return this.database.transaction(async transaction=>{
      const document=await this.dto(await this.document(projectId,documentId,false,transaction),transaction);
      const [version]=await this.select<VersionRow>(`${versionSelect} WHERE v.document_id=:documentId AND v.id=:versionId`,{documentId,versionId},transaction);
      if (!version) throw new ApiError(404,'VERSION_NOT_FOUND','Загруженная версия была удалена');
      return {document,version:versionDto(version),comparisonId,operationId};
    });
  }
  async update(projectId:number,documentId:number,input:UpdateDocumentInput) {
    return this.serial(()=>this.database.transaction({type:Transaction.TYPES.IMMEDIATE},async transaction=>{
      const row=await this.document(projectId,documentId,true,transaction);this.checkVersion(row,input.expectedUpdatedAt);
      await this.write('UPDATE documents SET name=:name,description=:description,search_text=:search,updated_at=:stamp WHERE id=:documentId',{documentId,name:input.name,description:input.description,search:`${input.name}\n${input.description??''}`.toLocaleLowerCase('ru-RU'),stamp:stampAfter(row.updated_at)},transaction);
      return this.dto(await this.document(projectId,documentId,false,transaction),transaction);
    }));
  }
  remove(projectId:number,documentId:number,expectedUpdatedAt:string|null) {
    return this.serial(async()=>{
      await this.recover();const id=randomUUID();
      await this.database.transaction({type:Transaction.TYPES.IMMEDIATE},async transaction=>{
        const row=await this.document(projectId,documentId,true,transaction);this.checkVersion(row,expectedUpdatedAt);
        const templatesAvailable=(await this.select("SELECT name FROM sqlite_master WHERE type='table' AND name='device_template_document_refs'",{},transaction)).length>0;
        if(templatesAvailable&&(await this.select('SELECT id FROM device_template_document_refs WHERE project_id=:projectId AND document_id=:documentId LIMIT 1',{projectId,documentId},transaction)).length)throw new ApiError(409,'DOCUMENT_IN_TEMPLATE','Документ используется в неизменяемой версии шаблона и не может быть удалён');
        const versions=await this.select<VersionRow>('SELECT * FROM document_versions WHERE document_id=:documentId',{documentId},transaction);
        for (const version of versions) {
          try { await storedFile(this.storageRoot,version.storage_path); }
          catch(error) { if (!(error instanceof ApiError && error.code==='DOCUMENT_FILE_MISSING')) throw error; }
        }
        await this.write("DELETE FROM background_jobs WHERE kind='document_comparison' AND subject_id IN (SELECT id FROM document_comparisons WHERE document_id=:documentId)",{documentId},transaction);
        await this.write('DELETE FROM document_comparisons WHERE document_id=:documentId',{documentId},transaction);
        if((await this.select("SELECT name FROM sqlite_master WHERE type='table' AND name='device_document_links'",{},transaction)).length)await this.write('DELETE FROM device_document_links WHERE project_id=:projectId AND document_id=:documentId',{projectId,documentId},transaction);
        await this.write('DELETE FROM document_versions WHERE document_id=:documentId',{documentId},transaction);
        await this.write('DELETE FROM documents WHERE id=:documentId',{documentId},transaction);
        await this.write("INSERT INTO storage_operations(id,kind,state,relative_path,result_project_id,payload,created_at,updated_at) VALUES(:id,'document_delete','committed',:relative,:projectId,:payload,:stamp,:stamp)",{id,relative:`document-deleted/${id}`,projectId,payload:JSON.stringify({files:versions.map(version=>version.storage_path)}),stamp:new Date().toISOString()},transaction);
      });
      let cleanupPending=false;
      try { await this.flushDeletions(); } catch { cleanupPending=true; }
      return {documentId,operationId:id,cleanupPending};
    });
  }
}
const services=new WeakMap<Sequelize,DocumentStorage>();
export function documentStorage(database:Sequelize,root=defaultStorageRoot) {
  let service=services.get(database);
  if (service && path.resolve(service.storageRoot)!==path.resolve(root)) throw new Error('Document storage root mismatch');
  if (!service) { service=new DocumentStorage(database,root);services.set(database,service); }return service;
}
export async function recoverDocumentStorage(database:Sequelize,root=defaultStorageRoot) {
  const tables=await database.query("SELECT name FROM sqlite_master WHERE type='table' AND name='schema_migrations'",{type:QueryTypes.SELECT});
  const versions=tables.length?await database.query<{version:number}>("SELECT version FROM schema_migrations WHERE version=10",{type:QueryTypes.SELECT}):[];
  if (versions.length) await documentStorage(database,root).recover();
}
