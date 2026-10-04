import { Sequelize, Transaction } from 'sequelize';
import { ApiError } from '../errors/ApiError';
import { signalRuleApplySchema, signalRulePolicySchema, signalRulePreviewSchema, signalRulesSchema, type SignalRule, type SignalRulePolicy, type SignalRulePreview } from '../contracts/signalRules';
import { DeviceAudit, type AuditActor } from './DeviceAudit';
import { EngineeringOperations, engineeringHash } from './EngineeringOperations';
import { ProjectDeviceWriter, type EngineeringWriteAction } from './ProjectDeviceWriter';
import { deviceSelection } from './deviceSelection';

type AppliedSignal={signalId:number;count:number};
export class SignalRules {
  private readonly operations:EngineeringOperations;
  private readonly audit:DeviceAudit;
  private readonly writer:ProjectDeviceWriter;
  constructor(database:Sequelize){this.operations=new EngineeringOperations(database);this.audit=new DeviceAudit(database);this.writer=new ProjectDeviceWriter(database);}
  private async readPolicy(projectId:number,transaction:Transaction):Promise<SignalRulePolicy> {
    const [row]=await this.operations.select<{rules_json:string;updated_at:string}>('SELECT rules_json,updated_at FROM project_signal_rule_policies WHERE project_id=:projectId',{projectId},transaction);
    return row?{rules:signalRulesSchema.parse(JSON.parse(row.rules_json)),updatedAt:row.updated_at}:{rules:[],updatedAt:null};
  }
  async policy(projectId:number){return this.operations.read(projectId,transaction=>this.readPolicy(projectId,transaction));}
  async savePolicy(projectId:number,raw:unknown,actorId:number) {
    const input=signalRulePolicySchema.parse(raw);
    return this.operations.write(projectId,async transaction=>{
      const previous=await this.readPolicy(projectId,transaction);
      if(previous.updatedAt!==input.expectedUpdatedAt)throw new ApiError(409,'SIGNAL_RULE_POLICY_CHANGED','Правила изменены другим запросом. Обновите профиль');
      const ids=[...new Set(input.rules.flatMap(rule=>rule.signals.map(signal=>signal.signalId)))];
      if(ids.length&&(await this.operations.select('SELECT id FROM signals WHERE id IN(:ids)',{ids},transaction)).length!==ids.length)throw new ApiError(404,'SIGNAL_NOT_FOUND','В правилах есть отсутствующее определение сигнала');
      const stamp=new Date(Math.max(Date.now(),(Date.parse(previous.updatedAt??'')||0)+1)).toISOString();
      await this.operations.execute('INSERT INTO project_signal_rule_policies(project_id,rules_json,updated_by,updated_at) VALUES(:projectId,:rules,:actorId,:stamp) ON CONFLICT(project_id) DO UPDATE SET rules_json=excluded.rules_json,updated_by=excluded.updated_by,updated_at=excluded.updated_at',{projectId,rules:JSON.stringify(input.rules),actorId,stamp},transaction);
      await this.operations.execute('DELETE FROM project_signal_rule_refs WHERE project_id=:projectId',{projectId},transaction);
      for(const signalId of ids)await this.operations.execute('INSERT INTO project_signal_rule_refs(project_id,signal_id) VALUES(:projectId,:signalId)',{projectId,signalId},transaction);
      return {rules:input.rules,updatedAt:stamp};
    });
  }
  private async plan(projectId:number,deviceIds:number[],transaction:Transaction) {
    const policy=await this.readPolicy(projectId,transaction),matched=new Map<number,SignalRule[]>();
    for(const rule of policy.rules.filter(rule=>rule.enabled)) {
      const selection=deviceSelection(projectId,{conditions:rule.conditions});
      const values={...selection.replacements,deviceIds,categories:rule.categories,types:rule.deviceTypes};
      const rows=await this.operations.select<{id:number}>('SELECT r.id FROM device_references r WHERE '+selection.where+' AND r.id IN(:deviceIds) AND r.dataCategory IN(:categories)'+(rule.deviceTypes.length?' AND r.deviceType IN(:types)':''),values,transaction);
      for(const row of rows)matched.set(row.id,[...(matched.get(row.id)??[]),rule]);
    }
    const snapshots=[],items:SignalRulePreview['items']=[],actions:EngineeringWriteAction[]=[],bindings:Array<{deviceId:number;signals:AppliedSignal[]}>=[];
    for(const deviceId of deviceIds) {
      const snapshot=await this.audit.capture(projectId,deviceId,transaction);
      if(!snapshot)throw new ApiError(404,'DEVICE_NOT_FOUND','Выбранное устройство не найдено в проекте');
      const [binding]=await this.operations.select<{applied_json:string}>('SELECT applied_json FROM project_signal_rule_bindings WHERE project_id=:projectId AND device_id=:deviceId',{projectId,deviceId},transaction);
      const old=(binding?JSON.parse(binding.applied_json):[]) as AppliedSignal[],previous=new Map(old.map(signal=>[signal.signalId,signal.count])),rules=matched.get(deviceId)??[];
      const demands=new Map<number,Array<{rule:SignalRule;count:number}>>();
      for(const rule of rules)for(const signal of rule.signals)demands.set(signal.signalId,[...(demands.get(signal.signalId)??[]),{rule,count:signal.count}]);
      const signals:SignalRulePreview['items'][number]['signals']=[],automaticSignals:AppliedSignal[]=[],removeAutomaticSignals:Array<{signalId:number;expectedCount:number}>=[],applied:AppliedSignal[]=[];
      for(const signalId of new Set([...demands.keys(),...previous.keys()])) {
        const requirements=demands.get(signalId)??[],counts=new Set(requirements.map(item=>item.count)),after=requirements[0]?.count??null,current=snapshot.signals.find(signal=>signal.signalId===signalId);
        const [definition]=await this.operations.select<{name:string;type:string}>('SELECT name,type FROM signals WHERE id=:signalId',{signalId},transaction);
        if(!definition&&requirements.length)throw new ApiError(404,'SIGNAL_NOT_FOUND','Определение сработавшего правила отсутствует');
        let disposition:SignalRulePreview['items'][number]['signals'][number]['disposition'],reason:string|null=null;
        if(counts.size>1){disposition='conflict';reason='Сработавшие правила задают разные количества: '+[...counts].join(', ');}
        else if(snapshot.overrides.includes(signalId)){disposition='excluded';reason='Ручное исключение сохранено';}
        else if(current?.source==='manual'){disposition='manual';reason='Ручное назначение сохранено';}
        else if(previous.has(signalId)&&current&&previous.get(signalId)!==current.count){disposition='protected';reason='Количество изменено после применения профиля';applied.push({signalId,count:previous.get(signalId)!});}
        else if(after===null){disposition=current?'remove':'unchanged';if(current)removeAutomaticSignals.push({signalId,expectedCount:current.count});}
        else {
          disposition=current?.count===after?'unchanged':current?'update':'create';
          automaticSignals.push({signalId,count:after});
          if(disposition!=='unchanged'||previous.has(signalId))applied.push({signalId,count:after});
        }
        signals.push({signalId,name:definition?.name??'Недоступное определение',type:definition?.type??'',before:current?.count??null,after,ruleIds:requirements.map(item=>item.rule.id),disposition,reason});
      }
      items.push({deviceId,designation:String(snapshot.device.posDesignation),matchedRules:rules.map(rule=>({id:rule.id,name:rule.name})),signals});
      actions.push({device:{kind:'preserve',deviceId},automaticSignals,removeAutomaticSignals,action:'signalRules'});bindings.push({deviceId,signals:applied});snapshots.push({snapshot,old});
    }
    const preview:SignalRulePreview={items,total:items.length,affected:items.filter(item=>item.signals.some(signal=>['create','update','remove'].includes(signal.disposition))).length,conflicts:items.reduce((count,item)=>count+item.signals.filter(signal=>signal.disposition==='conflict').length,0),policyUpdatedAt:policy.updatedAt,previewToken:engineeringHash({projectId,deviceIds,policy,items,snapshots})};
    return {preview,actions,bindings};
  }
  async preview(projectId:number,raw:{deviceIds:number[]}) {
    const input=signalRulePreviewSchema.parse(raw);return this.operations.read(projectId,async transaction=>(await this.plan(projectId,input.deviceIds,transaction)).preview);
  }
  async apply(projectId:number,raw:{deviceIds:number[];previewToken:string;requestKey:string},actor:AuditActor) {
    const input=signalRuleApplySchema.parse(raw);
    return this.operations.repeatSafe(projectId,'signal-rules',input,actor,async(transaction,operationId)=>{
      const {preview,actions,bindings}=await this.plan(projectId,input.deviceIds,transaction);
      if(preview.previewToken!==input.previewToken)throw new ApiError(409,'SIGNAL_RULE_PREVIEW_STALE','Данные или профиль изменились после предпросмотра');
      if(preview.conflicts)throw new ApiError(409,'SIGNAL_RULE_CONFLICT','Разные правила задают несовместимые количества. Исправьте профиль');
      await this.writer.applyEngineeringWrites(projectId,actions,transaction,{...actor,source:'signal-rules',operationId});
      for(const binding of bindings)await this.operations.execute('INSERT INTO project_signal_rule_bindings(project_id,device_id,applied_json,updated_at) VALUES(:projectId,:deviceId,:signals,:stamp) ON CONFLICT(project_id,device_id) DO UPDATE SET applied_json=excluded.applied_json,updated_at=excluded.updated_at',{projectId,deviceId:binding.deviceId,signals:JSON.stringify(binding.signals),stamp:new Date().toISOString()},transaction);
      return {operationId,updated:preview.affected,devices:input.deviceIds.length};
    });
  }
}
