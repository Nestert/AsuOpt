import { QueryTypes, Sequelize, Transaction } from 'sequelize';
import ExcelJS from 'exceljs';
import { ApiError } from '../errors/ApiError';
import { importPreviewSchema, importFieldLabels, type ImportPreviewInput } from '../contracts/imports';
import type { ImportHistoryItem, ImportHistoryQuery, ImportPage, ImportProfile, ImportProfileSave, ImportRetention } from '../contracts/importHistory';
import { deviceImports } from './DeviceImports';

type Raw=Record<string,unknown>;
type ProfileRow={id:number;project_id:number;name:string;format:'csv'|'xlsx';config_json:string;columns_json:string;author:string|null;created_at:string;updated_at:string};
const profileDto=(row:ProfileRow):ImportProfile=>({id:row.id,projectId:row.project_id,name:row.name,format:row.format,config:importPreviewSchema.parse(JSON.parse(row.config_json)),columns:JSON.parse(row.columns_json),createdBy:row.author,createdAt:row.created_at,updatedAt:row.updated_at});
const like=(input:string)=>'%'+input.replace(/[\\%_]/g,value=>'\\'+value)+'%';
export const importRetention:ImportRetention={source:'explicit',reports:'until_project_deleted',description:'Исходник и предпросмотр хранятся до явной очистки автором или администратором. Во время задания очистка запрещена. Метаданные, результаты, SHA-256 и ключи повторов сохраняются до удаления проекта. Очистка логическая; она не удаляет ранее созданные резервные копии и не гарантирует стирания свободных страниц SQLite.'};
export class ImportHistory {
  constructor(private readonly database:Sequelize){}
  private select<T extends object>(sql:string,replacements:Raw={},transaction?:Transaction){return this.database.query<T>(sql,{replacements,transaction,type:QueryTypes.SELECT});}
  private write(sql:string,replacements:Raw,transaction:Transaction){return this.database.query(sql,{replacements,transaction});}
  private async project(projectId:number,transaction?:Transaction,writable=false){
    const [project]=await this.select<{status:string}>('SELECT status FROM projects WHERE id=:projectId',{projectId},transaction);
    if(!project)throw new ApiError(404,'PROJECT_NOT_FOUND','Проект не найден');
    if(writable&&project.status==='archived')throw new ApiError(409,'PROJECT_ARCHIVED','Архивный проект доступен только для чтения');
    if(!(await this.select('SELECT version FROM schema_migrations WHERE version=15',{},transaction)).length)throw new ApiError(503,'MIGRATION_REQUIRED','Требуется офлайн-миграция 015');
  }
  async list(projectId:number,input:ImportHistoryQuery):Promise<ImportPage<ImportHistoryItem>>{
    return this.database.transaction(async transaction=>{
      await this.project(projectId,transaction);
      const where="s.project_id=:projectId AND s.filename LIKE :q ESCAPE '\\' AND COALESCE(u.username,'') LIKE :author ESCAPE '\\'"+(input.from?' AND s.created_at>=:from':'')+(input.to?' AND s.created_at<=:to':'');
      const values={...input,projectId,q:like(input.q),author:like(input.author)};
      const [count]=await this.select<{total:number}>(`SELECT COUNT(*) total FROM import_sessions s LEFT JOIN users u ON u.id=s.created_by WHERE ${where}`,values,transaction);
      const rows=await this.select<{id:string;project_id:number;filename:string;format:'csv'|'xlsx';sha256:string;created_at:string;job_id:string|null;created_by:number;author:string|null;source_bytes:number;retired_at:string|null;has_preview:number;state:ImportHistoryItem['status']|null;error:string|null}>(`SELECT s.id,s.project_id,s.filename,s.format,s.sha256,s.created_at,s.job_id,s.created_by,u.username author,length(s.source) source_bytes,s.retired_at,s.preview IS NOT NULL has_preview,j.state,j.error FROM import_sessions s LEFT JOIN users u ON u.id=s.created_by LEFT JOIN background_jobs j ON j.id=s.job_id WHERE ${where} ORDER BY s.created_at DESC,s.id DESC LIMIT :limit OFFSET :offset`,values,transaction);
      return{items:rows.map(row=>({id:row.id,projectId:row.project_id,filename:row.filename,format:row.format,sha256:row.sha256,createdAt:row.created_at,jobId:row.job_id,author:row.author,authorId:row.created_by,sourceAvailable:!row.retired_at,sourceBytes:row.source_bytes,retiredAt:row.retired_at,hasPreview:!!row.has_preview,status:row.state??'draft',error:row.error})),total:count.total,limit:input.limit,offset:input.offset};
    });
  }
  async profiles(projectId:number,q='',limit=25,offset=0):Promise<ImportPage<ImportProfile>>{
    return this.database.transaction(async transaction=>{
      await this.project(projectId,transaction);
      const values={projectId,q:like(q),limit,offset};
      const [count]=await this.select<{total:number}>("SELECT COUNT(*) total FROM import_profiles WHERE project_id=:projectId AND name LIKE :q ESCAPE '\\'",values,transaction);
      const rows=await this.select<ProfileRow>("SELECT p.*,u.username author FROM import_profiles p LEFT JOIN users u ON u.id=p.created_by WHERE p.project_id=:projectId AND p.name LIKE :q ESCAPE '\\' ORDER BY p.name,p.id LIMIT :limit OFFSET :offset",values,transaction);
      return{items:rows.map(profileDto),total:count.total,limit,offset};
    });
  }
  private async profile(projectId:number,id:number,transaction?:Transaction){
    const [row]=await this.select<ProfileRow>('SELECT p.*,u.username author FROM import_profiles p LEFT JOIN users u ON u.id=p.created_by WHERE p.project_id=:projectId AND p.id=:id',{projectId,id},transaction);
    if(!row)throw new ApiError(404,'IMPORT_PROFILE_NOT_FOUND','Профиль не найден в проекте');return row;
  }
  async saveProfile(projectId:number,input:ImportProfileSave,userId:number,id?:number):Promise<ImportProfile>{
    return this.database.transaction({type:Transaction.TYPES.IMMEDIATE},async transaction=>{
      await this.project(projectId,transaction,true);
      const [session]=await this.select<{preview:string|null;format:'csv'|'xlsx';retired_at:string|null}>('SELECT preview,format,retired_at FROM import_sessions WHERE project_id=:projectId AND id=:id',{projectId,id:input.sessionId},transaction);
      if(!session)throw new ApiError(404,'IMPORT_NOT_FOUND','Импорт не найден в проекте');
      if(session.retired_at||!session.preview)throw new ApiError(409,'IMPORT_PREVIEW_REQUIRED','Сначала сохраните проверенное сопоставление файла');
      const plan=JSON.parse(session.preview)as {config:ImportPreviewInput;table:{headers:string[]}};
      const config=importPreviewSchema.parse(plan.config);
      const columns=Object.entries(config.mapping).map(([field,index])=>({field,index,header:plan.table.headers[index]}));
      if(columns.some(column=>!column.header.trim()||plan.table.headers.filter(header=>header===column.header).length!==1))throw new ApiError(409,'IMPORT_PROFILE_HEADERS_AMBIGUOUS','Сопоставленные колонки должны иметь непустые уникальные заголовки для безопасного повторного использования');
      if((await this.select('SELECT id FROM import_profiles WHERE project_id=:projectId AND name=:name AND (:id IS NULL OR id<>:id)',{projectId,name:input.name,id:id??null},transaction)).length)throw new ApiError(409,'IMPORT_PROFILE_NAME_EXISTS','Профиль с таким именем уже существует',undefined,{name:['Выберите другое имя']});
      const stamp=new Date().toISOString(),values={projectId,id:id??null,name:input.name,format:session.format,config:JSON.stringify(config),columns:JSON.stringify(columns),actor:userId,stamp};
      if(id!==undefined){const old=await this.profile(projectId,id,transaction);if(!input.expectedUpdatedAt||old.updated_at!==input.expectedUpdatedAt)throw new ApiError(409,'IMPORT_PROFILE_STALE','Профиль изменился. Обновите список');if(stamp<=old.updated_at)values.stamp=new Date(Date.parse(old.updated_at)+1).toISOString();await this.write('UPDATE import_profiles SET name=:name,format=:format,config_json=:config,columns_json=:columns,updated_at=:stamp WHERE project_id=:projectId AND id=:id',values,transaction);}
      else {await this.write('INSERT INTO import_profiles(project_id,name,format,config_json,columns_json,created_by,created_at,updated_at) VALUES(:projectId,:name,:format,:config,:columns,:actor,:stamp,:stamp)',values,transaction);const [created]=await this.select<{id:number}>('SELECT last_insert_rowid() id',{},transaction);id=created.id;}
      return profileDto(await this.profile(projectId,id,transaction));
    });
  }
  async resolveProfile(projectId:number,id:number,sessionId:string):Promise<ImportPreviewInput>{
    await this.project(projectId);
    const profile=profileDto(await this.profile(projectId,id)),service=deviceImports(this.database),info=await service.info(projectId,sessionId);
    if(info.session.format!==profile.format)throw new ApiError(409,'IMPORT_PROFILE_FORMAT','Формат файла отличается от профиля');
    const analysis=await service.analyze(projectId,sessionId,profile.config.parse),mapping:Record<string,number>={},errors:Record<string,string[]>={};
    for(const column of profile.columns){const matches=analysis.table.headers.map((header,index)=>header===column.header?index:-1).filter(index=>index>=0);if(matches.length!==1)errors[column.field]=[matches.length?'Заголовок повторяется: '+column.header:'Нет колонки: '+column.header];else mapping[column.field]=matches[0];}
    if(Object.keys(errors).length)throw new ApiError(409,'IMPORT_PROFILE_COLUMNS','Проверьте колонки файла: профиль не применён',undefined,errors);
    return importPreviewSchema.parse({...profile.config,mapping});
  }
  async retire(projectId:number,id:string,user:{id:number;role:string}){
    return this.database.transaction({type:Transaction.TYPES.IMMEDIATE},async transaction=>{
      await this.project(projectId,transaction,true);
      const [session]=await this.select<{created_by:number;retired_at:string|null;job_id:string|null}>('SELECT created_by,retired_at,job_id FROM import_sessions WHERE id=:id AND project_id=:projectId',{id,projectId},transaction);
      if(!session)throw new ApiError(404,'IMPORT_NOT_FOUND','Импорт не найден в проекте');
      if(session.created_by!==user.id&&user.role!=='admin')throw new ApiError(403,'IMPORT_SOURCE_FORBIDDEN','Очистить исходник может автор или администратор');
      if(session.retired_at)return{retiredAt:session.retired_at};
      if((await this.select("SELECT id FROM background_jobs WHERE project_id=:projectId AND kind='device_import' AND state IN ('queued','running','cancel_requested') AND json_extract(payload,'$.sessionId')=:id",{projectId,id},transaction)).length)throw new ApiError(409,'IMPORT_SOURCE_BUSY','Сначала дождитесь завершения задания');
      const stamp=new Date().toISOString();await this.write("UPDATE import_sessions SET source=X'',preview=NULL,preview_token=NULL,retired_at=:stamp WHERE id=:id AND project_id=:projectId",{id,projectId,stamp},transaction);
      return{retiredAt:stamp};
    });
  }
  async xlsx(projectId:number,id:string,jobId:string){
    const report=await deviceImports(this.database).report(projectId,id,true,jobId);
    if(!['completed','failed','cancelled'].includes(report.job.status))throw new ApiError(409,'IMPORT_REPORT_PENDING','Задание ещё выполняется');
    const workbook=new ExcelJS.Workbook(),summary=workbook.addWorksheet('Результат'),rows=workbook.addWorksheet('Строки');
    summary.addRows([['Файл',report.session.filename],['SHA-256',report.session.sha256],['Создано',report.session.createdAt],['Задание',report.job.id],['Статус',report.job.status],['Ошибка',report.job.error??''],['Создано устройств',report.result?.appliedCounts.created??0],['Обновлено устройств',report.result?.appliedCounts.updated??0],['Завершено',report.result?.finishedAt??''],['Политика хранения',importRetention.description]]);
    rows.columns=[{header:'Физическая строка',key:'row',width:20},{header:'Обозначение',key:'designation',width:30},{header:'План',key:'status',width:20},{header:'Применено',key:'applied',width:15},{header:'Устройство',key:'device',width:18},{header:'Ошибки',key:'errors',width:60},{header:'Причина/изменения',key:'changes',width:90}];
    const labels={create:'Создать',update:'Обновить',skip:'Пропустить',error:'Ошибка'};
    for(const row of report.result?.rows??[])rows.addRow({row:row.rowNumber,designation:row.designation,status:labels[row.status],applied:row.applied?'Да':'Нет',device:row.deviceId??'',errors:row.errors.map(error=>(importFieldLabels[error.field]??error.field)+': '+error.message).join('\n'),changes:[row.reason??'',...row.changes.map(change=>(importFieldLabels[change.field]??change.field)+': '+String(change.before??'—')+' → '+String(change.after??'—'))].filter(Boolean).join('\n')});
    for(const sheet of [summary,rows]){sheet.views=[{state:'frozen',ySplit:1}];sheet.getRow(1).font={bold:true};sheet.eachRow(row=>{row.alignment={vertical:'top',wrapText:true};});}
    summary.getColumn(1).width=25;summary.getColumn(2).width=100;rows.autoFilter={from:'A1',to:'G1'};
    return Buffer.from(await workbook.xlsx.writeBuffer());
  }
}
