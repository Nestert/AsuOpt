import { createHash } from 'crypto';
import { QueryTypes, Sequelize, Transaction } from 'sequelize';
import { maintenanceScopeSchema, maintenanceApplySchema, type MaintenanceScope, type MaintenanceApply, type MaintenancePreview, type MaintenanceResult, type MaintenanceOverview } from '../contracts/maintenance';
import { ProjectAccess } from './ProjectAccess';
import { ApiError } from '../errors/ApiError';
import { documentStorage } from './DocumentStorage';
import { defaultStorageRoot } from '../storage/config';
import { storedFile } from '../storage/files';
import { quoteIdentifier } from '../migrations/sqliteTable';
import { WiringMaintenance, wiringMaintenanceTables } from './WiringMaintenance';
type Row=Record<string,unknown>;
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const ioTables=['io_cabinets','io_controllers','io_stations','io_slots','io_module_definitions','io_module_definition_versions','io_modules','io_module_slots','io_channels','io_channel_modes','io_assignments','io_audit_events'];
const tables=['saved_device_views','commissioning_attempts','commissioning_cases','commissioning_versions','commissioning_sheets','control_loop_reviews','control_loop_versions','control_loops','engineering_parameter_revisions','project_estimate_variants','project_revisions','project_revision_files',...wiringMaintenanceTables,'wire_audit_events',...ioTables,'projects','device_references','devices','device_identity_map','kips','zras','device_signals','signal_instances','device_signal_overrides','signals','signal_categories','device_type_signals','signal_generation_profiles','documents','document_versions','document_comparisons','background_jobs','job_notifications','import_sessions','storage_operations','maintenance_operations','device_document_links','device_audit_events','project_quality_policies','project_quality_exclusions','project_quality_runs','import_profiles','device_templates','device_template_versions','device_template_bindings','device_template_signal_refs','device_template_document_refs','engineering_operation_results','project_signal_rule_policies','project_signal_rule_refs','project_signal_rule_bindings','users'];
export class DatabaseMaintenance {
  constructor(private readonly database:Sequelize,private readonly storageRoot=defaultStorageRoot){}
  private select<T extends object=Row>(sql:string,replacements:Row={},transaction?:Transaction){return this.database.query<T>(sql,{replacements,transaction,type:QueryTypes.SELECT});}
  private write(sql:string,replacements:Row,transaction:Transaction){return this.database.query(sql,{replacements,transaction});}
  private async ready(transaction?:Transaction){const exists=await this.select("SELECT name FROM sqlite_master WHERE type='table' AND name='schema_migrations'",{},transaction);if(!exists.length||!(await this.select('SELECT version FROM schema_migrations WHERE version=12',{},transaction)).length)throw new ApiError(503,'MIGRATION_REQUIRED','Для обслуживания требуется миграция 012');}
  async overview():Promise<MaintenanceOverview>{return this.database.transaction(async transaction=>{
    await this.ready(transaction);const existing=new Set((await this.select<{name:string}>("SELECT name FROM sqlite_master WHERE type='table'",{},transaction)).map(row=>row.name));
    const rows=[];for(const name of tables){if(existing.has(name)){const [row]=await this.select<{count:number}>(`SELECT COUNT(*) AS count FROM ${quoteIdentifier(name)}`,{},transaction);rows.push({name,count:row.count});}}
    const [files]=await this.select<{count:number}>("SELECT COUNT(*) AS count FROM storage_operations WHERE kind IN ('project_delete','document_delete') AND state='committed'",{},transaction);
    const jobs=await this.select<{state:string;count:number}>('SELECT state,COUNT(*) AS count FROM background_jobs GROUP BY state',{},transaction);
    const check=await this.select<Record<string,string>>('PRAGMA quick_check',{},transaction);
    return{tables:rows,integrity:check.map(row=>Object.values(row)[0]),foreignKeyViolations:(await this.select('PRAGMA foreign_key_check',{},transaction)).length,pendingFileDeletions:files.count,runningJobs:jobs.filter(row=>['running','cancel_requested'].includes(row.state)).reduce((total,row)=>total+row.count,0),queuedJobs:jobs.find(row=>row.state==='queued')?.count??0,failedJobs:jobs.find(row=>row.state==='failed')?.count??0};
  });}
  private async snapshot(scope:MaintenanceScope,transaction:Transaction){
    await this.ready(transaction);const data:Record<string,Row[]>={},counts:Record<string,number>={};let project:MaintenancePreview['project']=null;
    const read=async(name:string,sql:string)=>{data[name]=await this.select(sql,'projectId' in scope?{id:scope.projectId}:{},transaction);};
    if(scope.action==='unused_signals'){
      const templateRefs=(await this.select("SELECT name FROM sqlite_master WHERE type='table' AND name='device_template_signal_refs'",{},transaction)).length>0;
      const ruleRefs=(await this.select("SELECT name FROM sqlite_master WHERE type='table' AND name='project_signal_rule_refs'",{},transaction)).length>0;
      const unused="NOT EXISTS(SELECT 1 FROM device_signals a WHERE a.signalId=signals.id)"+(templateRefs?" AND NOT EXISTS(SELECT 1 FROM device_template_signal_refs r WHERE r.signal_id=signals.id)":"")+(ruleRefs?" AND NOT EXISTS(SELECT 1 FROM project_signal_rule_refs r WHERE r.signal_id=signals.id)":"");
      await read('signals','SELECT * FROM signals WHERE '+unused+' ORDER BY id');
      data.overrides=data.signals.length?await this.select('SELECT * FROM device_signal_overrides WHERE signalId IN(:ids) ORDER BY deviceReferenceId,signalId',{ids:data.signals.map(row=>row.id)},transaction):[];
      counts.signals=data.signals.length;counts.overrides=data.overrides.length;
    }else{
      await read('projects','SELECT * FROM projects WHERE id=:id');const row=data.projects[0];if(!row)throw new ApiError(404,'PROJECT_NOT_FOUND','Проект не найден');
      project={id:Number(row.id),name:String(row.name),code:String(row.code),status:String(row.status)};
      if(scope.action==='project_delete'&&project.code==='DEFAULT')throw new ApiError(409,'DEFAULT_PROJECT_PROTECTED','Основной проект нельзя окончательно удалить');
      if(scope.action==='project_delete'){
        const versions=await this.select('SELECT version FROM schema_migrations WHERE version=21',{},transaction);
        if(versions.length&&(await this.select('SELECT 1 FROM project_revisions WHERE project_id=:id LIMIT 1',{id:scope.projectId},transaction)).length)throw new ApiError(409,'PROJECT_HAS_REVISIONS','Проект с сохранёнными выпусками можно архивировать, но нельзя удалить окончательно');
      }
      if(scope.action!=='project_delete'&&project.status==='archived')throw new ApiError(409,'PROJECT_ARCHIVED','Сначала восстановите проект из архива');
      const wiring=new WiringMaintenance(this.database),wiringData=await wiring.snapshot(scope.projectId,transaction,scope.action==='project_delete');
      if(scope.action==='project_wiring'){
        await wiring.requireCapability(transaction);
        if(!wiringData)throw new ApiError(503,'MIGRATION_REQUIRED','Для проводки требуется офлайн-миграция 019');
        Object.assign(data,wiringData);for(const [name,records]of Object.entries(wiringData))counts[name]=records.length;
        return{preview:{scope,project,counts,confirmation:project.code,previewToken:digest({scope,data})},data};
      }
      if(scope.action==='project_devices'||scope.action==='project_assignments')wiring.guard(scope.action,wiringData);
      if(scope.action==='project_delete'&&wiringData){Object.assign(data,wiringData);for(const [name,records]of Object.entries(wiringData))counts[name]=records.length;}
      await read('devices','SELECT * FROM device_references WHERE project_id=:id ORDER BY id');
      await read('assignments','SELECT a.* FROM device_signals a JOIN device_references d ON d.id=a.deviceReferenceId WHERE d.project_id=:id ORDER BY a.id');
      await read('overrides','SELECT a.* FROM device_signal_overrides a JOIN device_references d ON d.id=a.deviceReferenceId WHERE d.project_id=:id ORDER BY a.deviceReferenceId,a.signalId');
      counts.assignments=data.assignments.length;counts.overrides=data.overrides.length;
      if(scope.action!=='project_assignments'){
        for(const table of ['kips','zras'])await read(table,`SELECT a.* FROM ${table} a JOIN device_references d ON d.id=a.deviceReferenceId WHERE d.project_id=:id ORDER BY a.id`);
        await read('identity','SELECT a.* FROM device_identity_map a JOIN device_references d ON d.id=a.deviceReferenceId WHERE d.project_id=:id ORDER BY a.legacyDeviceId');
        counts.devices=data.devices.length;counts.kips=data.kips.length;counts.zras=data.zras.length;
      }
      const foundationTables=new Set((await this.select<{name:string}>("SELECT name FROM sqlite_master WHERE type='table'",{},transaction)).map(row=>row.name));
      if(foundationTables.has('io_assignments')){await read('io_assignments','SELECT * FROM io_assignments WHERE project_id=:id ORDER BY id');counts.io_assignments=data.io_assignments.length;}
      if(scope.action==='project_delete')for(const name of ioTables.filter(name=>name!=='io_assignments'))if(foundationTables.has(name)){await read(name,`SELECT * FROM ${name} WHERE project_id=:id`);counts[name]=data[name].length;}
      if(foundationTables.has('signal_instances')){await read('signal_instances','SELECT * FROM signal_instances WHERE project_id=:id ORDER BY id');counts.signal_instances=data.signal_instances.length;}
      if(foundationTables.has('engineering_parameter_revisions')){
        const kinds=scope.action==='project_assignments'?" AND subject_kind='signal'":'';
        await read('engineering_parameter_revisions','SELECT * FROM engineering_parameter_revisions WHERE project_id=:id'+kinds+' ORDER BY id');
        counts.engineering_parameter_revisions=data.engineering_parameter_revisions.length;
      }
      if(scope.action!=='project_assignments')for(const name of ['device_document_links','project_quality_exclusions','device_template_bindings','project_signal_rule_bindings'])if(foundationTables.has(name)){await read(name,`SELECT * FROM ${name} WHERE project_id=:id ORDER BY device_id`);counts[name]=data[name].length;}
      if(scope.action==='project_delete')for(const name of ['saved_device_views','commissioning_sheets','commissioning_versions','commissioning_cases','commissioning_attempts','control_loops','control_loop_versions','control_loop_reviews','project_members','project_tasks','project_remarks','project_estimate_variants','job_notifications','device_audit_events','project_quality_policies','project_quality_runs','import_profiles','device_templates','device_template_versions','device_template_document_refs','engineering_operation_results','project_signal_rule_policies','project_signal_rule_refs'])if(foundationTables.has(name)){await read(name,`SELECT * FROM ${name} WHERE project_id=:id`);counts[name]=data[name].length;}
      // Clearing rows must not race a pending or in-memory import for this project.
      await read('jobs','SELECT * FROM background_jobs WHERE project_id=:id ORDER BY id');
      await read('imports','SELECT id,preview_token,preview,job_id,sha256,created_at FROM import_sessions WHERE project_id=:id ORDER BY id');
      if(scope.action==='project_delete'){
        await read('legacy','SELECT * FROM devices WHERE project_id=:id ORDER BY id');
        await read('documents','SELECT * FROM documents WHERE project_id=:id ORDER BY id');
        await read('versions','SELECT v.* FROM document_versions v JOIN documents d ON d.id=v.document_id WHERE d.project_id=:id ORDER BY v.id');
        await read('comparisons','SELECT c.* FROM document_comparisons c JOIN documents d ON d.id=c.document_id WHERE d.project_id=:id ORDER BY c.id');
        const existing=new Set((await this.select<{name:string}>("SELECT name FROM sqlite_master WHERE type='table'",{},transaction)).map(row=>row.name));
        for(const name of ['device_type_signals','signal_generation_profiles'])if(existing.has(name))await read(name,`SELECT * FROM ${name} WHERE project_id=:id ORDER BY id`);
        counts.projects=1;counts.legacyDevices=data.legacy.length;counts.documents=data.documents.length;counts.versions=data.versions.length;counts.comparisons=data.comparisons.length;counts.jobs=data.jobs.length;counts.imports=data.imports.length;
        counts.files=new Set(data.versions.map(row=>row.storage_path)).size;
        for(const version of data.versions){try{await storedFile(this.storageRoot,String(version.storage_path));}catch(error){if(!(error instanceof ApiError&&error.code==='DOCUMENT_FILE_MISSING'))throw error;}}
      }else if(data.jobs.some(job=>job.kind==='device_import'&&['queued','running','cancel_requested'].includes(String(job.state))))throw new ApiError(409,'PROJECT_IMPORT_PENDING','Дождитесь завершения импорта перед очисткой проекта');
    }
    const confirmation=project?.code??'СПРАВОЧНИК',previewToken=digest({scope,data});
    return{preview:{scope,project,counts,confirmation,previewToken},data};
  }
  async preview(scope:MaintenanceScope, actorId?:number):Promise<MaintenancePreview>{
    scope=maintenanceScopeSchema.parse(scope);
    return this.database.transaction(async transaction=>{
      if(actorId!==undefined&&'projectId' in scope)await new ProjectAccess(this.database).require(scope.projectId,actorId,'owner',transaction);
      return (await this.snapshot(scope,transaction)).preview;
    });
  }
  private async devices(projectId:number,transaction:Transaction){
    const filters={id:projectId};
    await this.write('DELETE FROM device_signals WHERE project_id=:id',filters,transaction);
    for(const name of ['kips','zras','device_signal_overrides','device_identity_map'])await this.write(`DELETE FROM ${name} WHERE deviceReferenceId IN (SELECT id FROM device_references WHERE project_id=:id)`,filters,transaction);
    await this.write('UPDATE device_references SET parentDeviceReferenceId=NULL WHERE project_id=:id',filters,transaction);
    await this.write('DELETE FROM device_references WHERE project_id=:id',filters,transaction);
  }
  private async totals(ids:number[],transaction:Transaction){if(ids.length)await this.write('UPDATE signals SET totalCount=COALESCE((SELECT SUM(count) FROM device_signals WHERE signalId=signals.id),0) WHERE id IN (:ids)',{ids:[...new Set(ids)]},transaction);}
  async apply(input:MaintenanceApply,actorId:number):Promise<MaintenanceResult>{
    input=maintenanceApplySchema.parse(input);const fingerprint=digest({input,actorId});
    const result=await this.database.transaction({type:Transaction.TYPES.IMMEDIATE},async transaction=>{
      await this.ready(transaction);const [previous]=await this.select<{fingerprint:string;result:string;actor_id:number;project_id:number|null;action:string}>('SELECT fingerprint,result,actor_id,project_id,action FROM maintenance_operations WHERE id=:id',{id:input.requestKey},transaction);
      const {scope}=input;
      if(scope.action==='project_delete'&&previous?.action==='project_delete'&&previous.project_id===scope.projectId&&previous.actor_id===actorId){
        if(previous.fingerprint!==fingerprint)throw new ApiError(409,'MAINTENANCE_KEY_CONFLICT','Ключ уже использован для другой операции');
        return JSON.parse(previous.result) as MaintenanceResult;
      }
      if('projectId' in scope)await new ProjectAccess(this.database).require(scope.projectId,actorId,'owner',transaction);
      if(previous){if(previous.fingerprint!==fingerprint)throw new ApiError(409,'MAINTENANCE_KEY_CONFLICT','Ключ уже использован для другой операции');return JSON.parse(previous.result) as MaintenanceResult;}
      const {preview,data}=await this.snapshot(scope,transaction);
      if(preview.previewToken!==input.previewToken)throw new ApiError(409,'MAINTENANCE_CHANGED','Данные изменились. Повторите предпросмотр');
      if(input.confirmation!==preview.confirmation)throw new ApiError(400,'MAINTENANCE_CONFIRMATION','Введите код подтверждения',undefined,{confirmation:['Введите код точно как в предпросмотре']});
      const stamp=new Date().toISOString();
      if(scope.action==='unused_signals'){
        if(data.signals.length){const ids=data.signals.map(row=>row.id);await this.write('DELETE FROM device_signal_overrides WHERE signalId IN(:ids)',{ids},transaction);await this.write('DELETE FROM signals WHERE id IN(:ids)',{ids},transaction);}
      }else if(scope.action==='project_wiring'){
        await new WiringMaintenance(this.database).clear(scope.projectId,data,actorId,input.requestKey,transaction,true);
      }else{
        const replacements={id:scope.projectId};
        if(scope.action==='project_delete'&&data.wire_cables)await new WiringMaintenance(this.database).clear(scope.projectId,data,actorId,input.requestKey,transaction,false);
        if(data.io_assignments)await this.write('DELETE FROM io_assignments WHERE project_id=:id',replacements,transaction);
        if(scope.action==='project_assignments'){
          // Preserve explicit manual exclusions when a later auto-assign is requested.
          await this.write('INSERT OR IGNORE INTO device_signal_overrides(deviceReferenceId,signalId) SELECT deviceReferenceId,signalId FROM device_signals WHERE project_id=:id',replacements,transaction);
          await this.write('DELETE FROM device_signals WHERE project_id=:id',replacements,transaction);
        }else await this.devices(scope.projectId,transaction);
        await this.totals(data.assignments.map(row=>Number(row.signalId)),transaction);
        if(scope.action==='project_delete'){
          if(data.io_assignments)for(const name of ['io_modules','io_stations','io_controllers','io_cabinets','io_module_definitions','io_audit_events'])await this.write(`DELETE FROM ${name} WHERE project_id=:id`,replacements,transaction);
          if(data.device_templates)await this.write('DELETE FROM device_templates WHERE project_id=:id',replacements,transaction);
          await this.write('DELETE FROM import_sessions WHERE project_id=:id',replacements,transaction);
          await this.write('DELETE FROM background_jobs WHERE project_id=:id',replacements,transaction);
          for(const name of ['document_comparisons','document_versions'])await this.write(`DELETE FROM ${name} WHERE document_id IN (SELECT id FROM documents WHERE project_id=:id)`,replacements,transaction);
          await this.write('DELETE FROM documents WHERE project_id=:id',replacements,transaction);
          for(const name of ['device_type_signals','signal_generation_profiles'])if(data[name])await this.write(`DELETE FROM ${name} WHERE project_id=:id`,replacements,transaction);
          await this.write('DELETE FROM device_identity_map WHERE legacyDeviceId IN (SELECT id FROM devices WHERE project_id=:id)',replacements,transaction);
          await this.write('UPDATE devices SET parentId=NULL WHERE project_id=:id',replacements,transaction);
          await this.write('DELETE FROM devices WHERE project_id=:id',replacements,transaction);
          if(data.device_audit_events)await this.write('DELETE FROM device_audit_events WHERE project_id=:id',replacements,transaction);
          await this.write('DELETE FROM projects WHERE id=:id',replacements,transaction);
          await this.write("INSERT INTO storage_operations(id,kind,state,relative_path,result_project_id,payload,created_at,updated_at) VALUES(:key,'project_delete','committed',:relative,:id,:payload,:stamp,:stamp)",{...replacements,key:input.requestKey,relative:`project-deleted/${input.requestKey}`,payload:JSON.stringify({files:[...new Set(data.versions.map(row=>String(row.storage_path)))]}),stamp},transaction);
        }
      }
      const receipt:MaintenanceResult={operationId:input.requestKey,scope,counts:preview.counts,cleanupPending:scope.action==='project_delete'};
      await this.write('INSERT INTO maintenance_operations(id,action,project_id,actor_id,fingerprint,result,created_at) VALUES(:id,:action,:projectId,:actorId,:fingerprint,:result,:stamp)',{id:input.requestKey,action:scope.action,projectId:'projectId' in scope?scope.projectId:null,actorId,fingerprint,result:JSON.stringify(receipt),stamp},transaction);
      return receipt;
    });
    if(result.scope.action==='project_delete'){
      try{await documentStorage(this.database,this.storageRoot).flushDeletions();}catch{/* Manifest remains committed for recovery; SQL deletion is acknowledged. */}
      const [operation]=await this.select<{state:string}>('SELECT state FROM storage_operations WHERE id=:id',{id:result.operationId});result.cleanupPending=operation?.state!=='cleaned';
    }
    return result;
  }
  async recoverFiles(){await this.ready();await documentStorage(this.database,this.storageRoot).flushDeletions();return this.overview();}
}
