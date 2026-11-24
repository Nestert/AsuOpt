import { revisionRequiredTriggers } from '../migrations/021_project_revisions';
import { wiringRequiredTriggers } from '../migrations/019_wiring_connections';
import { createHash } from 'crypto';
import { QueryTypes, Sequelize } from 'sequelize';
import { migrations } from '../migrations/runner';
import { quoteIdentifier } from '../migrations/sqliteTable';
export interface ReadinessCheck { name:string; ready:boolean; code:string; details?:Record<string,unknown> }
const required:Record<string,string[]>={
  saved_device_views:['project_id','id','owner_id','scope','name','name_key','configuration_json','version','updated_at'],
  commissioning_sheets:['project_id','id','stage'],
  commissioning_versions:['project_id','sheet_id','version','id','release_id','name','actor_id','created_at','request_hash'],
  commissioning_cases:['project_id','sheet_id','version','id','ordinal','snapshot_json','fingerprint','baseline_json'],
  commissioning_attempts:['project_id','sheet_id','version','case_id','id','sequence','outcome','actual','performed_at','performer_id','performer_name','evidence_json','note','actor_id','recorded_at','request_hash'],
  control_loops:['project_id','id','code','code_key'],
  control_loop_versions:['project_id','loop_id','version','id','content_json','name_key','references_json','actor_id','created_at','request_hash'],
  control_loop_reviews:['project_id','loop_id','version','id','check_token','note','actor_id','reviewed_at','request_hash'],
  engineering_parameter_revisions:['project_id','id','subject_kind','subject_key','device_reference_id','signal_instance_id','revision','source_json','source_token','value_json','method','note','actor_id','recorded_at','request_hash'],
  project_tasks:['project_id','id','title','details','assignee_id','due_date','status','completed_at','created_by','updated_by','created_at','updated_at','request_hash'],
  project_remarks:['project_id','id','target_kind','target_id','target_label','device_id','document_id','text','status','resolved_at','created_by','updated_by','created_at','updated_at','request_hash'],
  project_members:['project_id','user_id','role'],
  auth_sessions:['id','user_id','created_at','expires_at','user_agent'],
  account_preferences:['user_id','start_section','device_page_size','updated_at'],
  wire_cables:['id','project_id','label','manufacturer','article','description','length_m','length_source','created_by','created_at','updated_at'],
  wire_cores:['id','project_id','cable_id','label','kind','color','section_mm2','description','created_by','created_at','updated_at'],
  wire_strips:['id','project_id','label','cabinet_id','location','description','created_by','created_at','updated_at'],
  wire_points:['id','project_id','kind','label','device_id','channel_id','strip_id','cabinet_id','description','created_by','created_at','updated_at'],
  wire_connections:['id','project_id','kind','core_id','label','article','section_mm2','from_point_id','to_point_id','sharing_kind','sharing_reason','description','created_by','created_at','updated_at'],
  wire_circuits:['id','project_id','label','kind','description','created_by','created_at','updated_at'],
  wire_circuit_connections:['project_id','circuit_id','connection_id'],wire_circuit_instances:['project_id','circuit_id','instance_id'],
  wire_audit_events:['id','project_id','entity_kind','entity_id','action','actor_id','before_json','after_json','operation_id','created_at'],
  io_cabinets:['id','project_id','name','location','description','created_by','created_at','updated_at'],
  io_controllers:['id','project_id','cabinet_id','name','model','description','reserve_json','created_by','created_at','updated_at'],
  io_stations:['id','project_id','controller_id','cabinet_id','name','model','created_by','created_at','updated_at'],
  io_slots:['id','project_id','station_id','label','ordinal','accepted_families_json','created_at','updated_at'],
  io_module_definitions:['id','project_id','name','archived','created_by','created_at','updated_at'],
  io_module_definition_versions:['id','project_id','definition_id','version_number','content_json','created_by','created_at'],
  io_modules:['id','project_id','station_id','definition_version_id','name','configuration_json','created_by','created_at','updated_at'],
  io_module_slots:['project_id','module_id','station_id','slot_id'],io_channels:['id','project_id','module_id','label','ordinal'],
  io_channel_modes:['project_id','channel_id','mode_key','io_type','interface_kind','interfaces_json'],
  io_assignments:['id','project_id','instance_id','channel_id','mode_key','controller_id','address','pinned','created_by','created_at','updated_at'],
  io_audit_events:['id','project_id','entity_kind','entity_id','action','actor_id','before_json','after_json','operation_id','created_at'],
  signal_instances:['id','project_id','device_id','signal_id','io_type','name','purpose','nature','electrical_interface','measure_unit','range_text','range_min','range_max','plc','review','reviewed_by','reviewed_at','created_by','created_at','updated_at'],
  job_notifications:['id','project_id','job_id','user_id','created_at','read_at'],
  import_profiles:['id','project_id','name','format','config_json','columns_json','created_by','created_at','updated_at'],
  device_templates:['id','project_id','name','archived','updated_at'],device_template_versions:['id','project_id','template_id','version_number','content_json'],
  device_template_bindings:['project_id','device_id','version_id','applied_json','document_links_json'],
  device_template_signal_refs:['version_id','signal_id'],device_template_document_refs:['project_id','version_id','document_id','document_version_id'],
  engineering_operation_results:['project_id','request_key','kind','fingerprint','result_json'],project_signal_rule_policies:['project_id','rules_json','updated_at'],
  project_signal_rule_refs:['project_id','signal_id'],project_signal_rule_bindings:['project_id','device_id','applied_json'],
  device_document_links:['project_id','device_id','document_id','version_id','role','page'],
  device_audit_events:['operation_id','project_id','device_id','actor_id','source','before_json','after_json'],
  project_quality_policies:['project_id','rules_json','updated_at'],project_quality_exclusions:['project_id','device_id','rule_id','reason'],
  project_quality_runs:['id','project_id','fingerprint','report_json','created_at'],
  project_estimate_variants:['id','project_id','name','version','content_json','created_by','updated_by','created_at','updated_at'],
  project_origin_groups:['project_id','family_id'],
  project_device_origins:['project_id','device_id','origin_id'],
  project_revisions:['id','project_id','number','name','comment','author_id','author_name','created_at','request_key','fingerprint','snapshot_json','snapshot_sha256'],
  project_revision_files:['revision_id','version_id','document_id','document_name','version_number','filename','storage_path','file_size','sha256'],
  projects:['id','name','code','status','description','settings','created_by','created_at','updated_at'],users:['id','username','email','password','role','is_active','created_at','updated_at'],
  device_references:['id','project_id','posDesignation','dataCategory','systemCode','parentDeviceReferenceId'],
  devices:['id','project_id'],device_identity_map:['legacyDeviceId','deviceReferenceId'],kips:['deviceReferenceId','unitArea','plc'],zras:['deviceReferenceId','unitArea','plc'],
  signals:['id','type','name','category','description','totalCount'],device_signals:['deviceReferenceId','signalId','count','project_id'],device_signal_overrides:['deviceReferenceId','signalId'],
  device_type_signals:['project_id'],signal_generation_profiles:['project_id'],
  documents:['id','project_id','name','description','created_by','created_at','updated_at','search_text'],document_versions:['id','document_id','version_number','filename','storage_path','mime_type','file_size','change_comment','uploaded_by','created_at','sha256'],
  document_comparisons:['id','document_id','status','base_version_id','target_version_id','report_text','report_json','warnings','started_at','finished_at','created_at'],
  storage_operations:['id','kind','state','relative_path','result_project_id','payload','created_at','updated_at'],background_jobs:['id','project_id','kind','state','stage','payload','attempts','subject_id','idempotency_key','completed','total','result','error','created_at','updated_at','created_by','parent_job_id'],
  import_sessions:['id','project_id','filename','format','sha256','source','created_by','created_at','preview','preview_token','job_id','retired_at'],maintenance_operations:['id','action','project_id','actor_id','fingerprint','result','created_at'],
};
export async function canonicalSchemaCheck(database:Sequelize):Promise<ReadinessCheck>{
  const check=(ready:boolean,code:string,details?:Record<string,unknown>):ReadinessCheck=>({name:'schema',ready,code,details});
  try{
    const tables=new Set((await database.query<{name:string}>("SELECT name FROM sqlite_master WHERE type='table'",{type:QueryTypes.SELECT})).map(row=>row.name));
    if(!tables.has('schema_migrations'))return check(false,'MIGRATIONS_REQUIRED',{requiredVersion:migrations.at(-1)!.version});
    const history=await database.query<{version:number;name:string;checksum:string}>('SELECT version,name,checksum FROM schema_migrations ORDER BY version',{type:QueryTypes.SELECT});
    if(history.some(row=>!migrations.some(migration=>migration.version===row.version)))return check(false,'MIGRATION_UNKNOWN');
    for(const migration of migrations){const row=history.find(entry=>entry.version===migration.version);if(!row)return check(false,'MIGRATIONS_REQUIRED',{requiredVersion:migrations.at(-1)!.version});const checksum=createHash('sha256').update(`${migration.version}:${migration.name}:${migration.revision}`).digest('hex');if(row.name!==migration.name||row.checksum!==checksum)return check(false,'MIGRATION_REVISION_MISMATCH',{version:migration.version});}
    for(const [table,fields]of Object.entries(required)){if(!tables.has(table))return check(false,'SCHEMA_TABLE_MISSING',{table});const columns=new Set((await database.query<{name:string}>(`PRAGMA table_info(${quoteIdentifier(table)})`,{type:QueryTypes.SELECT})).map(row=>row.name));const missing=fields.filter(field=>!columns.has(field));if(missing.length)return check(false,'SCHEMA_COLUMN_MISSING',{table,columns:missing});}
    const [devices]=await database.query<{sql:string}>("SELECT sql FROM sqlite_master WHERE type='table' AND name='device_references'",{type:QueryTypes.SELECT});
    if(!/\bAUTOINCREMENT\b/i.test(devices.sql))return check(false,'SCHEMA_CHECK_MISSING',{table:'device_references',capability:'non_reusable_id'});
    const [maintenance]=await database.query<{sql:string}>("SELECT sql FROM sqlite_master WHERE type='table' AND name='maintenance_operations'",{type:QueryTypes.SELECT});
    if(!/CHECK\s*\(\s*action\s+IN\s*\([^)]*'project_wiring'/i.test(maintenance.sql))return check(false,'SCHEMA_CHECK_MISSING',{table:'maintenance_operations',capability:'project_wiring'});
    const indices:Record<string,Record<string,string[]>>={saved_device_views:{idx_device_views_personal_name:['project_id','owner_id','name_key'],idx_device_views_shared_name:['project_id','name_key']},commissioning_versions:{idx_commissioning_version_request:['project_id','id']},commissioning_cases:{idx_commissioning_case_ordinal:['project_id','sheet_id','version','ordinal']},commissioning_attempts:{idx_commissioning_attempt_sequence:['project_id','sheet_id','version','case_id','sequence']},control_loops:{idx_control_loop_code:['project_id','code_key']},control_loop_versions:{idx_control_loop_write:['project_id','id']},control_loop_reviews:{idx_control_loop_check:['project_id','loop_id','version','check_token']},engineering_parameter_revisions:{idx_engineering_parameter_subject_revision:['project_id','subject_kind','subject_key','revision']},wire_connections:{idx_wire_core_connection:['project_id','core_id']},wire_points:{idx_wire_device_contact:['project_id','device_id','label'],idx_wire_channel_contact:['project_id','channel_id','label'],idx_wire_terminal_contact:['project_id','strip_id','label']},io_assignments:{idx_io_channel_assignment:['project_id','channel_id'],idx_io_instance_assignment:['project_id','instance_id'],idx_io_address_controller:['project_id','controller_id','address']},background_jobs:{idx_background_jobs_id_project:['project_id','id'],idx_background_jobs_retry_parent:['parent_job_id']},device_references:{idx_device_references_proj_pos:['project_id','posDesignation'],idx_device_references_id_project:['id','project_id']},signal_instances:{idx_signal_instances_id_project:['project_id','id'],idx_signal_instances_name_project:['project_id','name']},device_signals:{idx_device_signals_instance_identity:['project_id','deviceReferenceId','signalId'],idx_device_signals_reference_signal:['deviceReferenceId','signalId']},kips:{idx_kips_device_reference:['deviceReferenceId']},zras:{idx_zras_device_reference:['deviceReferenceId']}};
    for(const [table,names]of Object.entries(indices)){const actual=await database.query<{name:string;unique:number}>(`PRAGMA index_list(${quoteIdentifier(table)})`,{type:QueryTypes.SELECT});for(const [name,fields]of Object.entries(names)){if(!actual.some(index=>index.name===name&&index.unique===1))return check(false,'SCHEMA_INDEX_MISSING',{name});const columns=await database.query<{name:string}>(`PRAGMA index_info(${quoteIdentifier(name)})`,{type:QueryTypes.SELECT});if(JSON.stringify(columns.map(column=>column.name))!==JSON.stringify(fields))return check(false,'SCHEMA_INDEX_MISMATCH',{name});}}
    const nonUniqueIndices = {
      engineering_parameter_revisions: {
        idx_engineering_parameter_device: ['device_reference_id','project_id'],
        idx_engineering_parameter_signal: ['project_id','signal_instance_id'],
      },
      auth_sessions: { idx_auth_sessions_user_created: ['user_id', 'created_at', 'id'], idx_auth_sessions_expiry: ['expires_at'] },
      project_tasks: { idx_project_tasks_due: ['project_id','status','due_date','id'], idx_project_tasks_assignee: ['project_id','assignee_id'] },
      project_remarks: { idx_project_remarks_target: ['project_id','target_kind','target_id','created_at','id'] },
      project_members: { idx_project_members_user: ['user_id', 'project_id'] },
    };
    for (const [table, expected] of Object.entries(nonUniqueIndices)) {
      const actual = await database.query<{ name: string; partial: number }>(`PRAGMA index_list(${quoteIdentifier(table)})`, { type: QueryTypes.SELECT });
      for (const [name, fields] of Object.entries(expected)) {
        if (!actual.some(index => index.name === name && index.partial === 0)) return check(false, 'SCHEMA_INDEX_MISSING', { name });
        const columns = await database.query<{ name: string }>(`PRAGMA index_info(${quoteIdentifier(name)})`, { type: QueryTypes.SELECT });
        if (columns.map(column => column.name).join(',') !== fields.join(',')) return check(false, 'SCHEMA_INDEX_MISMATCH', { name });
      }
    }
    const triggers=new Set((await database.query<{name:string}>("SELECT name FROM sqlite_master WHERE type='trigger'",{type:QueryTypes.SELECT})).map(row=>row.name));
    for(const name of ['commissioning_release_project','commissioning_sheets_immutable','commissioning_versions_immutable','commissioning_cases_immutable','commissioning_attempts_immutable','control_loops_immutable','control_loop_versions_immutable','control_loop_reviews_immutable','engineering_parameter_revision_immutable','project_remarks_target_insert','project_remarks_target_immutable',...revisionRequiredTriggers,...wiringRequiredTriggers,'io_assignment_instance_immutable','io_definition_version_immutable','io_assignment_insert_compatible','io_assignment_update_compatible','io_signal_interface_guard','io_module_version_configuration','io_slot_family_guard','io_module_slot_guard','io_channel_definition_guard','io_mode_definition_guard','io_module_slot_immutable','io_station_controller_immutable','io_slot_position_immutable','io_module_configuration_immutable','io_channel_configuration_immutable','io_channel_mode_immutable',...['io_cabinets','io_controllers','io_stations','io_slots','io_module_definitions','io_modules','io_channels','io_assignments'].map(table=>table+'_identity_immutable'),'signal_instance_insert_guard','signal_instance_identity_immutable','signal_assignment_detail_count_guard','signal_definition_instance_type_guard','legacy_device_insert_disabled','canonical_assignment_required_insert','canonical_assignment_required_update','device_document_version_insert','device_document_version_update','device_template_version_immutable','device_template_document_version_insert'])if(!triggers.has(name))return check(false,'SCHEMA_TRIGGER_MISSING',{name});
    const integrity=await database.query<Record<string,string>>('PRAGMA quick_check',{type:QueryTypes.SELECT});if(integrity.length!==1||Object.values(integrity[0])[0]!=='ok')return check(false,'SQLITE_INTEGRITY_FAILED');
    if((await database.query('PRAGMA foreign_key_check',{type:QueryTypes.SELECT})).length)return check(false,'SQLITE_FOREIGN_KEYS_FAILED');
    const [enabled]=await database.query<{foreign_keys:number}>('PRAGMA foreign_keys',{type:QueryTypes.SELECT});if(enabled.foreign_keys!==1)return check(false,'SQLITE_FOREIGN_KEYS_DISABLED');
    const orphaned = await database.query(`SELECT p.id FROM projects p WHERE NOT EXISTS (
      SELECT 1 FROM project_members m JOIN users u ON u.id=m.user_id
      WHERE m.project_id=p.id AND m.role='owner' AND u.is_active=1 AND u.role IN ('admin','user')
    ) LIMIT 1`, { type: QueryTypes.SELECT });
    if (orphaned.length) return check(false, 'PROJECT_OWNER_REQUIRED');
    return check(true,'OK',{version:migrations.at(-1)!.version});
  }catch{return check(false,'DATABASE_CHECK_FAILED');}
}
