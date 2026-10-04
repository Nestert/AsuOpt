import { Sequelize, Transaction } from 'sequelize';
import { ApiError } from '../errors/ApiError';
import { createTemplateSchema, publishTemplateVersionSchema, templateArchiveSchema, templateContentSchema, templateCreateApplySchema, templateCreatePreviewSchema, templateUpdateApplySchema, templateUpdatePreviewSchema } from '../contracts/deviceTemplates';
import type { CreateTemplateInput, DeviceTemplate, DeviceTemplateVersion, PublishTemplateVersionInput, TemplateApplyResult, TemplateContent, TemplateCreateApplyInput, TemplateCreatePreviewInput, TemplateCreatePreview, TemplateUpdateApplyInput, TemplateUpdatePreviewInput, TemplateUpdatePreview, TemplateFieldDifference, TemplateSignalDifference } from '../contracts/deviceTemplates';
import type { DeviceDocumentInput } from '../contracts/deviceDocuments';
import type { DevicePatch, Page, UpdateDeviceInput } from '../contracts/devices';
import { DeviceAudit, type AuditActor } from './DeviceAudit';
import type { AuditSnapshot } from '../contracts/deviceAudit';
import { DeviceDocuments } from './DeviceDocuments';
import { EngineeringOperations, engineeringHash } from './EngineeringOperations';
import { ProjectDeviceWriter, type EngineeringWriteAction } from './ProjectDeviceWriter';

type TemplateRow = Omit<DeviceTemplate,'archived'> & {archived:number};
type VersionRow = {id:number;project_id:number;template_id:number;version_number:number;content_json:string;change_comment:string|null;created_by:number|null;created_at:string};
type OwnedLink = {id:number;input:DeviceDocumentInput};
type Applied = {content:TemplateContent;ownedSignals:Array<{signalId:number;count:number}>};
type Binding = {device_id:number;version_id:number;template_id:number;version_number:number;applied_json:string;document_links_json:string};
type Link = {id:number;documentId:number;versionId:number|null;role:DeviceDocumentInput['role'];page:number|null};
type UpdatePlan = {snapshot:AuditSnapshot;binding:Binding;fields:TemplateFieldDifference[];signals:TemplateSignalDifference[];action:EngineeringWriteAction;ownedSignals:Applied['ownedSignals'];links:Link[];removeLinks:number[];documents:TemplateUpdatePreview['items'][number]['documents'];cleanup:boolean};
const linkIdentity=(input:DeviceDocumentInput)=>JSON.stringify([input.documentId,input.versionId,input.role,input.page]);
const same=(left:unknown,right:unknown)=>JSON.stringify(left??null)===JSON.stringify(right??null);
const templateSelect='SELECT t.id,t.project_id AS projectId,t.name,t.description,t.archived,t.created_by AS createdBy,t.created_at AS createdAt,t.updated_at AS updatedAt,(SELECT id FROM device_template_versions WHERE template_id=t.id ORDER BY version_number DESC LIMIT 1) AS latestVersionId,(SELECT COUNT(*) FROM device_template_versions WHERE template_id=t.id) AS versionCount,(SELECT COUNT(*) FROM device_template_bindings b JOIN device_template_versions v ON v.id=b.version_id WHERE v.template_id=t.id) AS instances FROM device_templates t';

export class DeviceTemplates {
  private readonly operations:EngineeringOperations;
  private readonly audit:DeviceAudit;
  private readonly writer:ProjectDeviceWriter;
  private readonly documents:DeviceDocuments;
  constructor(database:Sequelize) {
    this.operations=new EngineeringOperations(database);this.audit=new DeviceAudit(database);this.writer=new ProjectDeviceWriter(database);this.documents=new DeviceDocuments(database);
  }
  private async template(projectId:number,id:number,transaction:Transaction):Promise<DeviceTemplate> {
    const [row]=await this.operations.select<TemplateRow>(templateSelect+' WHERE t.project_id=:projectId AND t.id=:id',{projectId,id},transaction);
    if(!row)throw new ApiError(404,'DEVICE_TEMPLATE_NOT_FOUND','Шаблон не найден в проекте');
    return {...row,archived:!!row.archived};
  }
  private async versionDTO(row:VersionRow,transaction:Transaction):Promise<DeviceTemplateVersion> {
    const content=templateContentSchema.parse(JSON.parse(row.content_json)),references=await this.references(row.project_id,content,transaction);
    return {id:row.id,templateId:row.template_id,projectId:row.project_id,number:row.version_number,content,references,changeComment:row.change_comment,createdBy:row.created_by,createdAt:row.created_at};
  }
  private async version(projectId:number,id:number,transaction:Transaction) {
    const [row]=await this.operations.select<VersionRow>('SELECT * FROM device_template_versions WHERE project_id=:projectId AND id=:id',{projectId,id},transaction);
    if(!row)throw new ApiError(404,'DEVICE_TEMPLATE_VERSION_NOT_FOUND','Версия шаблона не найдена в проекте');
    return this.versionDTO(row,transaction);
  }
  async list(projectId:number,limit=25,offset=0,q=''):Promise<Page<DeviceTemplate>> {
    return this.operations.read(projectId,async transaction=>{
      const values={projectId,limit,offset,q:'%'+q.replace(/[!%_]/g,char=>'!'+char)+'%'},where=" WHERE t.project_id=:projectId AND (t.name LIKE :q ESCAPE '!' OR COALESCE(t.description,'') LIKE :q ESCAPE '!')";
      const [{total}]=await this.operations.select<{total:number}>('SELECT COUNT(*) AS total FROM device_templates t'+where,values,transaction);
      const rows=await this.operations.select<TemplateRow>(templateSelect+where+' ORDER BY t.name,t.id LIMIT :limit OFFSET :offset',values,transaction);
      return {items:rows.map(row=>({...row,archived:!!row.archived})),total,limit,offset};
    });
  }
  async detail(projectId:number,id:number) {
    return this.operations.read(projectId,async transaction=>{const template=await this.template(projectId,id,transaction);return {template,version:await this.version(projectId,template.latestVersionId,transaction)};});
  }
  async versions(projectId:number,id:number,limit=25,offset=0):Promise<Page<DeviceTemplateVersion>> {
    return this.operations.read(projectId,async transaction=>{
      const template=await this.template(projectId,id,transaction);
      const rows=await this.operations.select<VersionRow>('SELECT * FROM device_template_versions WHERE project_id=:projectId AND template_id=:id ORDER BY version_number DESC LIMIT :limit OFFSET :offset',{projectId,id,limit,offset},transaction);
      return {items:await Promise.all(rows.map(row=>this.versionDTO(row,transaction))),total:template.versionCount,limit,offset};
    });
  }
  async getVersion(projectId:number,id:number) {return this.operations.read(projectId,transaction=>this.version(projectId,id,transaction));}
  async instances(projectId:number,templateId:number,limit=25,offset=0,q=''):Promise<Page<import('../contracts/deviceTemplates').TemplateInstance>> {
    return this.operations.read(projectId,async transaction=>{
      await this.template(projectId,templateId,transaction);
      const values={projectId,templateId,limit,offset,q:'%'+q.replace(/[!%_]/g,char=>'!'+char)+'%'},from=" FROM device_template_bindings b JOIN device_template_versions v ON v.id=b.version_id AND v.project_id=b.project_id JOIN device_references r ON r.id=b.device_id AND r.project_id=b.project_id WHERE b.project_id=:projectId AND v.template_id=:templateId AND r.posDesignation LIKE :q ESCAPE '!'";
      const [{total}]=await this.operations.select<{total:number}>('SELECT COUNT(*) AS total'+from,values,transaction);
      const items=await this.operations.select<import('../contracts/deviceTemplates').TemplateInstance>('SELECT r.id AS deviceId,r.posDesignation AS designation,r.deviceType,b.version_id AS versionId,v.version_number AS versionNumber'+from+' ORDER BY r.posDesignation,r.id LIMIT :limit OFFSET :offset',values,transaction);
      return {items,total,limit,offset};
    });
  }
  private async references(projectId:number,content:TemplateContent,transaction:Transaction) {
    const signals=content.signals.length?await this.operations.select<{id:number;name:string;type:string}>('SELECT id,name,type FROM signals WHERE id IN(:ids) ORDER BY id',{ids:content.signals.map(item=>item.signalId)},transaction):[];
    if(signals.length!==content.signals.length)throw new ApiError(404,'SIGNAL_NOT_FOUND','Определение сигнала шаблона отсутствует в справочнике');
    const documents=[];
    for(const link of content.documents) {
      const [document]=await this.operations.select<{id:number;name:string;resolvedVersionId:number|null;versionNumber:number|null;sha256:string|null}>('SELECT d.id,d.name,v.id AS resolvedVersionId,v.version_number AS versionNumber,v.sha256 FROM documents d LEFT JOIN document_versions v ON v.id=COALESCE(:versionId,(SELECT id FROM document_versions WHERE document_id=d.id ORDER BY version_number DESC,id DESC LIMIT 1)) AND v.document_id=d.id WHERE d.id=:documentId AND d.project_id=:projectId',{projectId,...link},transaction);
      if(!document)throw new ApiError(404,'DOCUMENT_NOT_FOUND','Документ шаблона не найден в проекте');
      if(link.versionId!==null&&document.resolvedVersionId!==link.versionId)throw new ApiError(404,'VERSION_NOT_FOUND','Закреплённая версия не принадлежит документу');
      documents.push({...document,input:link});
    }
    return {signals,documents};
  }
  private async insertVersion(projectId:number,templateId:number,number:number,input:CreateTemplateInput,actorId:number,transaction:Transaction) {
    await this.references(projectId,input.content,transaction);
    await this.operations.execute('INSERT INTO device_template_versions(project_id,template_id,version_number,content_json,change_comment,created_by,created_at) VALUES(:projectId,:templateId,:number,:content,:comment,:actorId,:stamp)',{projectId,templateId,number,content:JSON.stringify(input.content),comment:input.changeComment,actorId,stamp:new Date().toISOString()},transaction);
    const [{id}]=await this.operations.select<{id:number}>('SELECT last_insert_rowid() AS id',{},transaction);
    for(const signal of input.content.signals)await this.operations.execute('INSERT INTO device_template_signal_refs(version_id,signal_id) VALUES(:id,:signalId)',{id,...signal},transaction);
    for(const link of input.content.documents)await this.operations.execute('INSERT INTO device_template_document_refs(project_id,version_id,document_id,document_version_id,role,page) VALUES(:projectId,:id,:documentId,:versionId,:role,:page)',{projectId,id,...link},transaction);
    return this.version(projectId,id,transaction);
  }
  async create(projectId:number,raw:CreateTemplateInput,actorId:number) {
    const input=createTemplateSchema.parse(raw);
    return this.operations.write(projectId,async transaction=>{
      const stamp=new Date().toISOString();
      await this.operations.execute('INSERT INTO device_templates(project_id,name,description,created_by,created_at,updated_at) VALUES(:projectId,:name,:description,:actorId,:stamp,:stamp)',{projectId,...input,actorId,stamp},transaction);
      const [{id}]=await this.operations.select<{id:number}>('SELECT last_insert_rowid() AS id',{},transaction);
      const version=await this.insertVersion(projectId,id,1,input,actorId,transaction);
      return {template:await this.template(projectId,id,transaction),version};
    });
  }
  async publish(projectId:number,id:number,raw:PublishTemplateVersionInput,actorId:number) {
    const input=publishTemplateVersionSchema.parse(raw);
    return this.operations.write(projectId,async transaction=>{
      const template=await this.template(projectId,id,transaction);
      if(template.archived)throw new ApiError(409,'DEVICE_TEMPLATE_ARCHIVED','Сначала верните шаблон из архива');
      if(template.latestVersionId!==input.expectedLatestVersionId)throw new ApiError(409,'DEVICE_TEMPLATE_CHANGED','У шаблона уже появилась новая версия. Обновите библиотеку');
      const version=await this.insertVersion(projectId,id,template.versionCount+1,input,actorId,transaction);
      const stamp=new Date(Math.max(Date.now(),Date.parse(template.updatedAt)+1)).toISOString();
      await this.operations.execute('UPDATE device_templates SET name=:name,description=:description,updated_at=:stamp WHERE id=:id AND project_id=:projectId',{projectId,id,...input,stamp},transaction);
      return {template:await this.template(projectId,id,transaction),version};
    });
  }
  async archive(projectId:number,id:number,raw:{archived:boolean;expectedUpdatedAt:string}) {
    const input=templateArchiveSchema.parse(raw);
    return this.operations.write(projectId,async transaction=>{
      const template=await this.template(projectId,id,transaction);
      if(template.updatedAt!==input.expectedUpdatedAt)throw new ApiError(409,'DEVICE_TEMPLATE_CHANGED','Шаблон изменён другим запросом');
      await this.operations.execute('UPDATE device_templates SET archived=:archived,updated_at=:stamp WHERE id=:id AND project_id=:projectId',{projectId,id,archived:input.archived?1:0,stamp:new Date(Math.max(Date.now(),Date.parse(template.updatedAt)+1)).toISOString()},transaction);
      return this.template(projectId,id,transaction);
    });
  }
  private async activeVersion(projectId:number,versionId:number,transaction:Transaction) {
    const version=await this.version(projectId,versionId,transaction),template=await this.template(projectId,version.templateId,transaction);
    if(template.archived)throw new ApiError(409,'DEVICE_TEMPLATE_ARCHIVED','Шаблон в архиве. Новое применение запрещено');
    const references=await this.references(projectId,version.content,transaction);
    return {version,template,references};
  }
  private async createPlan(projectId:number,input:TemplateCreatePreviewInput,transaction:Transaction):Promise<TemplateCreatePreview> {
    const {version,template,references}=await this.activeVersion(projectId,input.versionId,transaction);
    const existing=await this.operations.select<{id:number;posDesignation:string}>('SELECT id,posDesignation FROM device_references WHERE project_id=:projectId AND posDesignation IN(:designations) ORDER BY id',{projectId,designations:input.designations},transaction);
    const occupied=new Set(existing.map(item=>item.posDesignation)),items=input.designations.map(designation=>({designation,conflict:occupied.has(designation)}));
    return {version,total:items.length,items,previewToken:engineeringHash({projectId,input,version,template,references,existing})};
  }
  async previewCreate(projectId:number,raw:TemplateCreatePreviewInput) {
    const input=templateCreatePreviewSchema.parse(raw);return this.operations.read(projectId,transaction=>this.createPlan(projectId,input,transaction));
  }
  private async saveBinding(projectId:number,deviceId:number,version:DeviceTemplateVersion,ownedSignals:Applied['ownedSignals'],ownedLinks:OwnedLink[],transaction:Transaction) {
    await this.operations.execute('INSERT INTO device_template_bindings(project_id,device_id,version_id,applied_json,document_links_json,updated_at) VALUES(:projectId,:deviceId,:versionId,:applied,:links,:stamp) ON CONFLICT(project_id,device_id) DO UPDATE SET version_id=excluded.version_id,applied_json=excluded.applied_json,document_links_json=excluded.document_links_json,updated_at=excluded.updated_at',{projectId,deviceId,versionId:version.id,applied:JSON.stringify({content:version.content,ownedSignals}),links:JSON.stringify(ownedLinks),stamp:new Date().toISOString()},transaction);
  }
  async applyCreate(projectId:number,raw:TemplateCreateApplyInput,actor:AuditActor) {
    const input=templateCreateApplySchema.parse(raw);
    return this.operations.repeatSafe(projectId,'template-create',input,actor,async(transaction,operationId)=>{
      const plan=await this.createPlan(projectId,{versionId:input.versionId,designations:input.designations},transaction);
      if(plan.items.some(item=>item.conflict))throw new ApiError(409,'DEVICE_DUPLICATE','В проекте уже есть одно из обозначений ряда');
      if(plan.previewToken!==input.previewToken)throw new ApiError(409,'TEMPLATE_PREVIEW_STALE','Набор или данные изменились. Проверьте ряд снова');
      const content=plan.version.content;
      const actions:EngineeringWriteAction[]=input.designations.map(posDesignation=>({device:{kind:'create',input:{device:{...content.device,posDesignation},...(content.kip?{kip:content.kip}:{}),...(content.zra?{zra:content.zra}:{})}},automaticSignals:content.signals.map(signal=>({signalId:signal.signalId,count:signal.count})),action:'templateCreate'}));
      const deviceIds=await this.writer.applyEngineeringWrites(projectId,actions,transaction,{...actor,operationId,source:'template'},false);
      for(const deviceId of deviceIds) {
        const links:OwnedLink[]=[];
        for(const link of content.documents){const result=await this.documents.addInTransaction(projectId,deviceId,link,actor.actorId??null,transaction);if(result.created)links.push({id:result.id,input:link});}
        await this.saveBinding(projectId,deviceId,plan.version,content.signals.map(signal=>({signalId:signal.signalId,count:signal.count})),links,transaction);
        await this.audit.record(projectId,deviceId,null,'templateCreate',{...actor,operationId,source:'template'},transaction);
      }
      return {operationId,deviceIds,created:deviceIds.length,updated:0} satisfies TemplateApplyResult;
    });
  }
  private async updatePlan(projectId:number,input:TemplateUpdatePreviewInput,transaction:Transaction) {
    const active=await this.activeVersion(projectId,input.versionId,transaction),content=active.version.content;
    const plans:UpdatePlan[]=[],referenceCache=new Map<number,DeviceTemplateVersion['references']>();
    for(const deviceId of input.deviceIds) {
      const snapshot=await this.audit.capture(projectId,deviceId,transaction);
      if(!snapshot)throw new ApiError(404,'DEVICE_NOT_FOUND','Устройство не найдено в проекте');
      const [binding]=await this.operations.select<Binding>('SELECT b.*,v.template_id,v.version_number FROM device_template_bindings b JOIN device_template_versions v ON v.id=b.version_id WHERE b.project_id=:projectId AND b.device_id=:deviceId',{projectId,deviceId},transaction);
      if(!binding||binding.template_id!==active.template.id)throw new ApiError(409,'TEMPLATE_BINDING_MISMATCH','Выбранная позиция не связана с этим шаблоном');
      const previous=JSON.parse(binding.applied_json) as Applied, fields:TemplateFieldDifference[]=[];
      if(!referenceCache.has(binding.version_id))referenceCache.set(binding.version_id,await this.references(projectId,previous.content,transaction));
      const documentReferences=[...active.references.documents,...referenceCache.get(binding.version_id)!.documents];
      const documentMetadata=(link:DeviceDocumentInput)=>{const document=documentReferences.find(item=>linkIdentity(item.input)===linkIdentity(link));return {documentName:document?.name??'Документ недоступен',versionNumber:document?.versionNumber??null};};
      const categoryChanged=snapshot.device.dataCategory!==content.device.dataCategory;
      const cleanup=categoryChanged&&[snapshot.kip,snapshot.zra].some(row=>row&&Object.values(row).some(value=>value!==null&&value!==''));
      const patches:Record<'device'|'kip'|'zra',Record<string,unknown>>={device:{},kip:{},zra:{}};
      for(const scope of ['device','kip','zra'] as const) {
        if(scope!=='device'&&scope!==content.device.dataCategory) {
          if(categoryChanged)for(const [field,before]of Object.entries(snapshot[scope]??{}))if(before!==null&&before!=='')fields.push({scope,field,before,after:null,preserved:!input.clearPreviousParameters});
          continue;
        }
        const target=content[scope]??{},old=previous.content[scope]??{};
        for(const field of new Set([...Object.keys(old),...Object.keys(target)])) {
          const before=snapshot[scope]?.[field]??null,after=(target as Record<string,unknown>)[field]??null;
          if(same(before,after))continue;
          const preserved=input.preserveEditedParameters&&!same(before,(old as Record<string,unknown>)[field])&&!(categoryChanged&&input.clearPreviousParameters);
          fields.push({scope,field,before,after,preserved});if(!preserved)patches[scope][field]=after;
        }
      }
      const signals:TemplateSignalDifference[]=[],automaticSignals:Applied['ownedSignals']=[],removeAutomaticSignals:Array<{signalId:number;expectedCount:number}>=[],ownedSignals:Applied['ownedSignals']=[];
      const oldSignals=new Map(previous.ownedSignals.map(item=>[item.signalId,item.count])),desired=new Map(content.signals.map(item=>[item.signalId,item.count]));
      for(const signalId of new Set([...oldSignals.keys(),...desired.keys()])) {
        const current=snapshot.signals.find(item=>item.signalId===signalId),after=desired.get(signalId)??null;
        const [definition]=await this.operations.select<{name:string}>('SELECT name FROM signals WHERE id=:signalId',{signalId},transaction);
        let reason:string|null=null;
        if(snapshot.overrides.includes(signalId))reason='Ручное исключение сохранено';
        else if(current?.source==='manual')reason='Ручное назначение сохранено';
        else if(current&&(oldSignals.get(signalId)!==current.count))reason='Назначение другого происхождения или изменённое количество сохранено';
        const preserved=reason!==null;
        signals.push({signalId,name:definition?.name??'Недоступное определение',before:current?.count??null,after,preserved,reason});
        if(!preserved&&after!==null){automaticSignals.push({signalId,count:after});ownedSignals.push({signalId,count:after});}
        if(!preserved&&after===null&&current)removeAutomaticSignals.push({signalId,expectedCount:current.count});
      }
      const links=await this.operations.select<Link>('SELECT id,document_id AS documentId,version_id AS versionId,role,page FROM device_document_links WHERE project_id=:projectId AND device_id=:deviceId ORDER BY id',{projectId,deviceId},transaction);
      const ownedLinks=JSON.parse(binding.document_links_json) as OwnedLink[],desiredLinks=new Set(content.documents.map(linkIdentity)),removeLinks:number[]=[],documents:UpdatePlan['documents']=[];
      for(const link of ownedLinks)if(!desiredLinks.has(linkIdentity(link.input))&&links.some(row=>row.id===link.id&&linkIdentity(row)===linkIdentity(link.input))){removeLinks.push(link.id);documents.push({documentId:link.input.documentId,versionId:link.input.versionId,role:link.input.role,page:link.input.page,...documentMetadata(link.input),action:'remove'});}
      for(const link of content.documents)documents.push({documentId:link.documentId,versionId:link.versionId,role:link.role,page:link.page,...documentMetadata(link),action:links.some(row=>linkIdentity(row)===linkIdentity(link))?'keep':'add'});
      const changeFields=Object.values(patches).some(patch=>Object.keys(patch).length>0);
      const action:EngineeringWriteAction={device:changeFields?{kind:'update',deviceId,input:{expectedUpdatedAt:snapshot.updatedAt,device:patches.device as DevicePatch,...(Object.keys(patches.kip).length?{kip:patches.kip}:{}),...(Object.keys(patches.zra).length?{zra:patches.zra}:{}),clearPreviousParameters:input.clearPreviousParameters} as UpdateDeviceInput}:{kind:'preserve',deviceId},automaticSignals,removeAutomaticSignals,action:'templateUpdate'};
      plans.push({snapshot,binding,fields,signals,action,ownedSignals,links,removeLinks,documents,cleanup});
    }
    const items=plans.map(plan=>({deviceId:plan.binding.device_id,designation:String(plan.snapshot.device.posDesignation),previousVersionId:plan.binding.version_id,previousVersionNumber:plan.binding.version_number,fields:plan.fields,signals:plan.signals,documents:plan.documents,categoryCleanupRequired:plan.cleanup}));
    const preview:TemplateUpdatePreview={items,total:items.length,affected:plans.filter(plan=>plan.binding.version_id!==active.version.id||plan.fields.some(field=>!field.preserved)||plan.signals.some(signal=>!signal.preserved&&!same(signal.before,signal.after))||plan.documents.some(link=>link.action!=='keep')).length,previewToken:engineeringHash({projectId,input,active,plans})};
    return {preview,plans,version:active.version};
  }
  async previewUpdate(projectId:number,raw:TemplateUpdatePreviewInput) {
    const input=templateUpdatePreviewSchema.parse(raw);return this.operations.read(projectId,async transaction=>(await this.updatePlan(projectId,input,transaction)).preview);
  }
  async applyUpdate(projectId:number,raw:TemplateUpdateApplyInput,actor:AuditActor) {
    const input=templateUpdateApplySchema.parse(raw);
    return this.operations.repeatSafe(projectId,'template-update',input,actor,async(transaction,operationId)=>{
      const {preview,plans,version}=await this.updatePlan(projectId,{versionId:input.versionId,deviceIds:input.deviceIds,clearPreviousParameters:input.clearPreviousParameters,preserveEditedParameters:input.preserveEditedParameters},transaction);
      if(preview.previewToken!==input.previewToken)throw new ApiError(409,'TEMPLATE_PREVIEW_STALE','Данные изменились после предпросмотра обновления');
      if(plans.some(plan=>plan.cleanup)&&!input.clearPreviousParameters)throw new ApiError(409,'CATEGORY_PARAMETERS_PRESENT','Обновление требует явного разрешения очистки параметров предыдущей категории');
      const deviceIds=await this.writer.applyEngineeringWrites(projectId,plans.map(plan=>plan.action),transaction,{...actor,operationId,source:'template'},false);
      for(const plan of plans) {
        const deviceId=plan.binding.device_id,owned:OwnedLink[]=[],previous=JSON.parse(plan.binding.document_links_json) as OwnedLink[];
        if(plan.removeLinks.length)await this.operations.execute('DELETE FROM device_document_links WHERE project_id=:projectId AND device_id=:deviceId AND id IN(:ids)',{projectId,deviceId,ids:plan.removeLinks},transaction);
        for(const link of version.content.documents){const result=await this.documents.addInTransaction(projectId,deviceId,link,actor.actorId??null,transaction);if(result.created||previous.some(row=>row.id===result.id))owned.push({id:result.id,input:link});}
        await this.saveBinding(projectId,deviceId,version,plan.ownedSignals,owned,transaction);
        await this.audit.record(projectId,deviceId,plan.snapshot,'templateUpdate',{...actor,operationId,source:'template'},transaction);
      }
      return {operationId,deviceIds,created:0,updated:preview.affected} satisfies TemplateApplyResult;
    });
  }
  async binding(projectId:number,deviceId:number) {
    return this.operations.read(projectId,async transaction=>{
      if(!await this.audit.capture(projectId,deviceId,transaction))throw new ApiError(404,'DEVICE_NOT_FOUND','Устройство не найдено в проекте');
      const [binding]=await this.operations.select<{templateId:number;versionId:number;versionNumber:number;templateName:string}>('SELECT v.template_id AS templateId,v.id AS versionId,v.version_number AS versionNumber,t.name AS templateName FROM device_template_bindings b JOIN device_template_versions v ON v.id=b.version_id JOIN device_templates t ON t.id=v.template_id WHERE b.project_id=:projectId AND b.device_id=:deviceId',{projectId,deviceId},transaction);
      return binding??null;
    });
  }
}
