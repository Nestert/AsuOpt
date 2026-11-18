import { useEffect, useState } from 'react';
import { Alert, App, Button, Card, Input, Space, Table, Tabs, Tag, Typography } from 'antd';
import { useBlocker, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useProject } from '../../contexts/ProjectContext';
import { projectKey, workspaceError } from '../../workspace/api';
import { Loading, QueryError } from '../../workspace/QueryState';
import type { CreateTemplateInput, DeviceTemplate, DeviceTemplateVersion } from '../../../../server/src/contracts/deviceTemplates';
import type { SignalRule, SignalRulePolicy } from '../../../../server/src/contracts/signalRules';
import { deviceLabels, kipLabels, zraLabels } from '../../../../server/src/contracts/devices';
import { engineeringFilterLabels } from '../../../../server/src/contracts/deviceFilters';
import { documentRoleLabels } from '../../../../server/src/contracts/deviceDocuments';
import { typicalApi } from './api';
import TemplateEditor from './TemplateEditor';
import SignalRulesEditor from './SignalRulesEditor';
import ApplicationReview from './ApplicationReview';
import './typical.css';

function VersionView({version}:{version:DeviceTemplateVersion}){
  const values=(labels:Record<string,string>,data:object|undefined)=><dl>{Object.entries(data??{}).map(([key,value])=><div key={key}><dt>{labels[key]??key}</dt><dd>{key==='dataCategory'?({kip:'КИП',zra:'ЗРА',unknown:'Без категории'}[value as 'kip'|'zra'|'unknown']):String(value??'—')}</dd></div>)}</dl>;
  return <><Typography.Paragraph>v{version.number} · {new Date(version.createdAt).toLocaleString('ru-RU')}{version.changeComment?' · '+version.changeComment:''}</Typography.Paragraph>
    <div className="typical-detail"><Card size="small" title="Общие параметры">{values(deviceLabels,version.content.device)}</Card><Card size="small" title="Специальные параметры">{values(version.content.device.dataCategory==='kip'?kipLabels:zraLabels,version.content.kip??version.content.zra)}</Card></div>
    <Table className="spaced" size="small" rowKey="signalId" pagination={false} dataSource={version.content.signals} columns={[{title:'Сигнал',render:(_,row)=>{const signal=version.references.signals.find(item=>item.id===row.signalId);return signal?signal.type+' · '+signal.name:'Определение недоступно';}},{title:'Количество',dataIndex:'count'}]} locale={{emptyText:'В наборе нет сигналов'}}/>
    <Table className="spaced" size="small" rowKey={row=>JSON.stringify([row.documentId,row.versionId,row.role,row.page])} pagination={false} dataSource={version.content.documents} scroll={{x:600}} columns={[{title:'Документ',render:(_,row)=>version.references.documents.find(item=>item.id===row.documentId)?.name??'Документ недоступен'},{title:'Роль',dataIndex:'role',render:role=>documentRoleLabels[role as keyof typeof documentRoleLabels]},{title:'Версия',render:(_,row)=>{const document=version.references.documents.find(item=>item.id===row.documentId&&item.input.versionId===row.versionId);return (row.versionId===null?'Последняя · ':'')+(document?.versionNumber?'v'+document.versionNumber:'Нет файла');}},{title:'Страница',dataIndex:'page',render:value=>value??'—'}]} locale={{emptyText:'Документы не включены в набор'}}/>
  </>;
}
export default function TypicalPage(){
  const {currentProjectId,currentProject}=useProject(),projectId=currentProjectId!,archived=currentProject?.status==='archived',readonly=archived||currentProject?.role==='reader';
  const {templateId:routeId}=useParams(),templateId=/^[1-9]\d*$/.test(routeId??'')?Number(routeId):undefined;
  const [url,setUrl]=useSearchParams(),navigate=useNavigate(),client=useQueryClient(),{message,modal}=App.useApp();
  const tab=url.get('tab')==='rules'?'rules':'templates',q=url.get('q')??'',page=Math.floor(Math.max(1,Math.min(1000000,Number(url.get('page'))||1))),requestedVersion=/^[1-9]\d*$/.test(url.get('version')??'')?Number(url.get('version')):undefined;
  const [historyPage,setHistoryPage]=useState(1),[editing,setEditing]=useState<'new'|'version'>(),[rulesOpen,setRulesOpen]=useState(false),[application,setApplication]=useState<'create'|'update'|'rules'>(),[dirty,setDirty]=useState(false),[appBusy,setAppBusy]=useState(false),[error,setError]=useState<string>();
  const [editorSnapshot,setEditorSnapshot]=useState<{template:DeviceTemplate;version:DeviceTemplateVersion}>(),[rulesSnapshot,setRulesSnapshot]=useState<SignalRulePolicy>();
  const params={q,limit:25,offset:(page-1)*25};
  const library=useQuery({queryKey:[...projectKey(projectId),'device-templates',params],queryFn:({signal})=>typicalApi.templates(projectId,params,signal),enabled:tab==='templates'});
  const detail=useQuery({queryKey:[...projectKey(projectId),'device-template',templateId],queryFn:({signal})=>typicalApi.detail(projectId,templateId!,signal),enabled:!!templateId&&tab==='templates'});
  const history=useQuery({queryKey:[...projectKey(projectId),'template-versions',templateId,historyPage],queryFn:({signal})=>typicalApi.versions(projectId,templateId!,(historyPage-1)*10,signal),enabled:!!templateId&&tab==='templates'});
  const selectedVersion=useQuery({queryKey:[...projectKey(projectId),'template-version',requestedVersion],queryFn:({signal})=>typicalApi.version(projectId,requestedVersion!,signal),enabled:!!requestedVersion&&!!templateId&&tab==='templates'});
  const version=requestedVersion?selectedVersion.data?.templateId===templateId?selectedVersion.data:undefined:detail.data?.version;
  const policy=useQuery({queryKey:[...projectKey(projectId),'signal-rule-policy'],queryFn:({signal})=>typicalApi.policy(projectId,signal),enabled:tab==='rules'});
  const refresh=async()=>{await client.invalidateQueries({queryKey:projectKey(projectId)});};
  const save=useMutation({mutationFn:(input:CreateTemplateInput)=>editing==='new'?typicalApi.create(projectId,input):typicalApi.publish(projectId,templateId!,{...input,expectedLatestVersionId:editorSnapshot!.template.latestVersionId}),onSuccess:async()=>{setEditing(undefined);setDirty(false);setError(undefined);await refresh();void message.success('Версия шаблона сохранена');},onError:failure=>setError(workspaceError(failure).message)});
  const saveRules=useMutation({mutationFn:(rules:SignalRule[])=>typicalApi.savePolicy(projectId,rules,rulesSnapshot!.updatedAt),onSuccess:async()=>{setRulesOpen(false);setDirty(false);setError(undefined);await refresh();void message.success('Профиль сохранён');},onError:failure=>setError(workspaceError(failure).message)});
  const archive=useMutation({mutationFn:(template:DeviceTemplate)=>typicalApi.archive(projectId,template.id,!template.archived,template.updatedAt),onSuccess:refresh,onError:failure=>void message.error(workspaceError(failure).message)});
  const busy=appBusy||save.isPending||saveRules.isPending;
  const blocker=useBlocker(({currentLocation,nextLocation})=>(dirty||busy)&&(currentLocation.pathname!==nextLocation.pathname||currentLocation.search!==nextLocation.search));
  useEffect(()=>{
    if(blocker.state!=='blocked'||busy)return;
    const dialog=modal.confirm({title:'Есть несохранённые изменения',content:'Перейти и потерять черновик типового решения?',okText:'Перейти без сохранения',cancelText:'Остаться',onOk:()=>{setDirty(false);blocker.proceed();},onCancel:()=>blocker.reset()});return()=>dialog.destroy();
  },[blocker,busy,modal]);
  useEffect(()=>{const guard=(event:BeforeUnloadEvent)=>{if(dirty||busy){event.preventDefault();event.returnValue='';}};window.addEventListener('beforeunload',guard);return()=>window.removeEventListener('beforeunload',guard);},[dirty,busy]);
  useEffect(()=>{setHistoryPage(1);},[templateId]);
  const change=(updates:Record<string,string|undefined>)=>{const next=new URLSearchParams(url);for(const [name,value]of Object.entries(updates)){if(value===undefined)next.delete(name);else next.set(name,value);}setUrl(next);};
  return <div className="page typical-page"><div className="typical-heading"><div className="page-title"><Typography.Title level={3}>Типовые решения</Typography.Title><Typography.Text type="secondary">Версии устройств и проверяемые правила сигналов</Typography.Text></div></div>
    {archived&&<Alert type="info" showIcon message="Архивный проект: версии и профиль доступны для чтения."/>}
    <Tabs activeKey={tab} onChange={value=>change({tab:value==='rules'?'rules':undefined})} items={[{key:'templates',label:'Шаблоны устройств'},{key:'rules',label:'Правила сигналов'}]}/>
    {tab==='templates'?<>
      <Card><div className="typical-toolbar"><Input.Search aria-label="Поиск шаблонов" placeholder="Название или описание" key={q} defaultValue={q} maxLength={255} style={{width:400}} allowClear onSearch={value=>change({q:value||undefined,page:undefined})}/><Button type="primary" disabled={readonly} onClick={()=>{setError(undefined);setEditorSnapshot(undefined);setEditing('new');}}>Новый шаблон</Button></div>
        {library.isError?<QueryError error={library.error} retry={library.refetch}/>:<Table<DeviceTemplate> className="spaced" rowKey="id" loading={library.isPending||library.isFetching} dataSource={library.data?.items??[]} scroll={{x:720}} pagination={{current:page,pageSize:25,total:library.data?.total??0,showSizeChanger:false,onChange:next=>change({page:String(next)})}} columns={[{title:'Шаблон',render:(_,template)=><Button type="link" className="position-link" onClick={()=>{const next=new URLSearchParams(url);next.delete('version');void navigate('/projects/'+projectId+'/typical/'+template.id+(next.size?'?'+next.toString():''));}}>{template.name}</Button>},{title:'Описание',dataIndex:'description'},{title:'Версий',dataIndex:'versionCount'},{title:'Устройств',dataIndex:'instances'},{title:'Статус',render:(_,template)=><Tag>{template.archived?'Архив':'Действует'}</Tag>}]} locale={{emptyText:'Шаблоны не найдены'}}/>}
      </Card>
      {templateId&&(detail.isError?<QueryError error={detail.error} retry={detail.refetch}/>:detail.isPending?<Loading/>:<Card title={detail.data.template.name} extra={<Button onClick={()=>void navigate('/projects/'+projectId+'/typical')}>Закрыть шаблон</Button>}>
        <Space wrap><Button disabled={readonly||detail.data.template.archived||!version} onClick={()=>{setError(undefined);setEditorSnapshot({template:structuredClone(detail.data.template),version:structuredClone(version!)});setEditing('version');}}>Новая версия</Button><Button disabled={readonly||detail.data.template.archived||!version} onClick={()=>setApplication('create')}>Создать устройства</Button><Button disabled={readonly||detail.data.template.archived||!version||!detail.data.template.instances} onClick={()=>setApplication('update')}>Обновить устройства</Button><Button disabled={readonly||archive.isPending} onClick={()=>archive.mutate(detail.data.template)}>{detail.data.template.archived?'Вернуть из архива':'Архивировать шаблон'}</Button></Space>
        <Typography.Paragraph className="spaced" type="secondary">Новая версия не меняет ранее созданные позиции. Для обновления выберите устройства и проверьте различия.</Typography.Paragraph>
        {requestedVersion&&selectedVersion.isError?<QueryError error={selectedVersion.error} retry={selectedVersion.refetch}/>:requestedVersion&&selectedVersion.isPending?<Loading/>:requestedVersion&&selectedVersion.data?.templateId!==templateId?<Alert type="error" message="Выбранная версия относится к другому шаблону."/>:version&&<VersionView version={version}/>}
        <Typography.Title level={5}>История версий</Typography.Title>
        {history.isError?<QueryError error={history.error} retry={history.refetch}/>:<Table rowKey="id" size="small" loading={history.isPending} dataSource={history.data?.items??[]} pagination={{current:historyPage,pageSize:10,total:history.data?.total??0,showSizeChanger:false,onChange:setHistoryPage}} columns={[{title:'Версия',dataIndex:'number',render:number=>'v'+number},{title:'Дата',dataIndex:'createdAt',render:value=>new Date(value).toLocaleString('ru-RU')},{title:'Комментарий',dataIndex:'changeComment'},{title:'Просмотр',render:(_,row)=><Button onClick={()=>change({version:String(row.id)})}>Открыть v{row.number}</Button>}]} scroll={{x:600}}/>}
      </Card>)}
    </>:<Card title="Профиль проекта" extra={<Space wrap><Button disabled={readonly||!policy.data} onClick={()=>{setError(undefined);setRulesSnapshot(structuredClone(policy.data!));setRulesOpen(true);}}>Редактировать правила</Button><Button disabled={readonly||!policy.data} type="primary" onClick={()=>setApplication('rules')}>Применить профиль</Button></Space>}>
      {policy.isError?<QueryError error={policy.error} retry={policy.refetch}/>:policy.isPending?<Loading/>:<>
        <Typography.Paragraph>Сохранено правил: {policy.data.rules.length}. Назначения меняются после выбора устройств и предпросмотра.</Typography.Paragraph>
        <Table rowKey="id" dataSource={policy.data.rules} scroll={{x:700}} pagination={{pageSize:20}} columns={[{title:'Правило',dataIndex:'name'},{title:'Статус',render:(_,rule)=><Tag>{rule.enabled?'Включено':'Выключено'}</Tag>},{title:'Категории',render:(_,rule)=>rule.categories.map(category=>({kip:'КИП',zra:'ЗРА',unknown:'Без категории'}[category])).join(', ')},{title:'Типы',render:(_,rule)=>rule.deviceTypes.join(', ')||'Любые'},{title:'Условия',render:(_,rule)=>rule.conditions.map(condition=>engineeringFilterLabels[condition.field]+' '+(condition.operator==='empty'?'не заполнено':condition.operator==='equals'?'= '+condition.value:'содержит '+condition.value)).join('; ')||'Вся категория'},{title:'Сигналов',render:(_,rule)=>rule.signals.length}]} locale={{emptyText:'Профиль пуст. Добавьте инженерные правила.'}}/>
      </>}
    </Card>}
    {editing&&(editing==='new'||editorSnapshot)&&<TemplateEditor projectId={projectId} template={editing==='version'?editorSnapshot?.template:undefined} version={editing==='version'?editorSnapshot?.version:undefined} busy={save.isPending} error={error} onSave={input=>save.mutate(input)} onDirty={setDirty} onClose={()=>{setEditing(undefined);setDirty(false);}}/>}
    {rulesOpen&&rulesSnapshot&&<SignalRulesEditor policy={rulesSnapshot} busy={saveRules.isPending} error={error} onSave={rules=>saveRules.mutate(rules)} onDirty={setDirty} onClose={()=>{setRulesOpen(false);setDirty(false);}}/>}
    {application&&(application==='rules'||version)&&<ApplicationReview projectId={projectId} mode={application} version={version} onDirty={setDirty} onBusy={setAppBusy} onClose={()=>{setApplication(undefined);setDirty(false);}}/>}
  </div>;
}
