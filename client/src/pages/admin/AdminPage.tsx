import { useEffect, useRef, useState } from 'react';
import { Alert, App, Button, Card, Descriptions, Input, Modal, Space, Table, Tag, Typography } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, Navigate, useBlocker, useNavigate } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { useProject } from '../../contexts/ProjectContext';
import { Loading, QueryError } from '../../workspace/QueryState';
import { workspaceError } from '../../workspace/api';
import { maintenanceActions, type MaintenancePreview, type MaintenanceScope } from '../../../../server/src/contracts/maintenance';
import { newRequestKey } from '../documents/api';
import { maintenanceApi } from './api';
import './admin.css';
const counts:Record<string,string>={wire_cables:'Кабели',wire_cores:'Жилы',wire_strips:'Клеммные полосы',wire_points:'Точки подключения',wire_connections:'Соединения',wire_circuits:'Цепи',wire_circuit_connections:'Соединения в цепях',wire_circuit_instances:'Экземпляры сигналов в цепях',wire_audit_events:'История проводки',projects:'Проекты',devices:'Устройства',legacyDevices:'Прежние записи устройств',kips:'КИП',zras:'ЗРА',assignments:'Назначения',overrides:'Ручные исключения',documents:'Документы',versions:'Версии',comparisons:'Сравнения',jobs:'Фоновые задания',imports:'Сеансы импорта',files:'Пути файлов',signals:'Неиспользуемые сигналы'};
const explanations={project_wiring:'Удаляет кабели, жилы, клеммы, точки подключения, соединения и цепи текущего проекта. Устройства, количество сигналов, размещение I/O, документы и история проводки сохраняются.',project_devices:'Удаляет все устройства, параметры и назначения текущего проекта. Проект и документы сохраняются.',project_assignments:'Снимает назначения текущего проекта. Устройства и параметры сохраняются. Исключения защищают снятые назначения от повторного автоматического добавления.',project_delete:'Удаляет проект, устройства, параметры, назначения, настройки, документы, версии и задания. Файлы других проектов сохраняются.',unused_signals:'Удаляет из общего справочника только сигналы без назначений во всех проектах. Назначенные сигналы сохраняются.'};
export default function AdminPage(){
  const {user}=useAuth(),{currentProjectId,currentProject}=useProject(),client=useQueryClient(),navigate=useNavigate(),{message}=App.useApp();
  const allowed=user?.role==='admin';
  const overview=useQuery({queryKey:['admin','overview'],queryFn:({signal})=>maintenanceApi.overview(signal),enabled:allowed});
  const [scope,setScope]=useState<MaintenanceScope>(),[preview,setPreview]=useState<MaintenancePreview>(),[confirmation,setConfirmation]=useState(''),[failure,setFailure]=useState<unknown>(),[receipt,setReceipt]=useState<string>();
  const key=useRef(newRequestKey());
  const previewAbort=useRef<AbortController|null>(null),acknowledged=useRef(false);
  useEffect(()=>()=>{previewAbort.current?.abort();},[]);
  const check=useMutation({mutationFn:async(target:MaintenanceScope)=>{previewAbort.current?.abort();const controller=new AbortController();previewAbort.current=controller;return{result:await maintenanceApi.preview(target,controller.signal),controller};},onSuccess:({result,controller})=>{if(!controller.signal.aborted){setPreview(result);setConfirmation('');key.current=newRequestKey();}},onError:error=>{if((error as {code?:string}).code!=='ERR_CANCELED')setFailure(error);}});
  const refresh=async()=>{await Promise.all([client.invalidateQueries({queryKey:['admin']}),client.invalidateQueries({queryKey:['projects']}),client.invalidateQueries({queryKey:['project']}),client.invalidateQueries({queryKey:['signal-catalog']})]);};
  const apply=useMutation({mutationFn:async()=>{if(!preview)throw new Error('Сначала получите предпросмотр');acknowledged.current=false;return maintenanceApi.apply({scope:preview.scope,previewToken:preview.previewToken,confirmation,requestKey:key.current});},onSuccess:async result=>{
    acknowledged.current=true;
    setScope(undefined);setPreview(undefined);setFailure(undefined);setConfirmation('');setReceipt(result.cleanupPending?'Данные удалены. Очистка файлов ожидает повторного запуска.':'Операция завершена');
    if(result.scope.action==='project_delete'){await client.cancelQueries({queryKey:['project',result.scope.projectId]});client.removeQueries({queryKey:['project',result.scope.projectId]});localStorage.removeItem('currentProjectId');void navigate('/projects');}
    await refresh();void message.success('Операция выполнена');
  },onError:error=>setFailure(error)});
  const recover=useMutation({mutationFn:maintenanceApi.recover,onSuccess:async()=>{setReceipt('Очистка файлов завершена');await refresh();},onError:error=>{void message.error(workspaceError(error).message);}});
  const blocker=useBlocker(()=>apply.isPending&&!acknowledged.current);
  useEffect(()=>{if(blocker.state==='blocked'&&!apply.isPending)blocker.reset();},[blocker,apply.isPending]);
  useEffect(()=>{const guard=(event:BeforeUnloadEvent)=>{if(apply.isPending){event.preventDefault();event.returnValue='';}};window.addEventListener('beforeunload',guard);return()=>window.removeEventListener('beforeunload',guard);},[apply.isPending]);
  const open=(action:keyof typeof maintenanceActions)=>{
    const target:MaintenanceScope=action==='unused_signals'?{action}:{action,projectId:currentProjectId!};setScope(target);setPreview(undefined);setConfirmation('');setFailure(undefined);setReceipt(undefined);check.mutate(target);
  };
  const projectMismatch=!!scope&&'projectId' in scope&&scope.projectId!==currentProjectId;
  useEffect(()=>{if(projectMismatch&&!apply.isPending){previewAbort.current?.abort();setScope(undefined);setPreview(undefined);setConfirmation('');setFailure(undefined);}},[projectMismatch,apply.isPending]);
  const close=()=>{if(!apply.isPending){previewAbort.current?.abort();setScope(undefined);}};
  if(!allowed)return <Navigate to="../devices" replace/>;
  return <div className="page admin-page"><div className="page-title"><Typography.Title level={3}>Обслуживание базы</Typography.Title><Space wrap><Typography.Text type="secondary">Администратор · {currentProject?.code} · {currentProject?.name}</Typography.Text><Link to="/admin/operations">Состояние сервиса</Link></Space></div>
    {receipt&&<Alert type="success" showIcon message={receipt}/>}
    {overview.isError?<QueryError error={overview.error} retry={overview.refetch}/>:overview.isPending?<Loading/>:<>
      <Card title="Состояние" extra={<Button loading={overview.isFetching} onClick={()=>{void overview.refetch();}}>Обновить состояние</Button>}><div className="admin-status"><Tag color={overview.data.integrity.length===1&&overview.data.integrity[0]==='ok'?'green':'red'}>SQLite: {overview.data.integrity.join(', ')}</Tag><Tag color={overview.data.foreignKeyViolations?'red':'green'}>Ошибки связей: {overview.data.foreignKeyViolations}</Tag><Tag>В очереди: {overview.data.queuedJobs}</Tag><Tag>Выполняется: {overview.data.runningJobs}</Tag><Tag>Ошибки заданий: {overview.data.failedJobs}</Tag><Tag>Очистка файлов: {overview.data.pendingFileDeletions}</Tag></div>{overview.data.pendingFileDeletions>0&&<Button loading={recover.isPending} onClick={()=>recover.mutate()}>Повторить очистку файлов</Button>}</Card>
      <div className="admin-actions">{(Object.keys(maintenanceActions) as Array<keyof typeof maintenanceActions>).map(action=><Card key={action} title={action==='project_wiring'?'Проводка проекта':action==='unused_signals'?'Общий справочник':action==='project_delete'?'Окончательное удаление':action==='project_devices'?'Устройства проекта':'Назначения проекта'}><Typography.Paragraph>{explanations[action]}</Typography.Paragraph><Button danger disabled={apply.isPending||(action!=='unused_signals'&&currentProject?.role!==undefined&&currentProject.role!=='owner')||((action==='project_devices'||action==='project_assignments'||action==='project_wiring')&&currentProject?.status==='archived')||(action==='project_delete'&&currentProject?.code==='DEFAULT')} onClick={()=>open(action)}>{maintenanceActions[action]}</Button></Card>)}</div>
      <Card title="Количество записей"><Table rowKey="name" dataSource={overview.data.tables} pagination={false} columns={[{title:'Таблица',dataIndex:'name',render:value=><span className="admin-table-name">{value}</span>},{title:'Записей',dataIndex:'count',width:110}]} size="small"/></Card>
    </>}
    <Modal open={!!scope&&(!projectMismatch||apply.isPending)} title={scope&&maintenanceActions[scope.action]} width={680} destroyOnClose footer={null} closable={!apply.isPending} maskClosable={!apply.isPending} onCancel={close}>
      {scope&&<Typography.Paragraph>{explanations[scope.action]}</Typography.Paragraph>}
      {apply.isPending&&<Alert showIcon type="info" message="Операция выполняется. Дождитесь ответа перед переходом."/>}
      {check.isPending?<Loading/>:preview&&<><Typography.Text strong>{preview.project?`${preview.project.code} · ${preview.project.name}`:'Общий справочник всех проектов'}</Typography.Text><Descriptions className="admin-preview" column={1} size="small" items={Object.entries(preview.counts).map(([name,count])=>({key:name,label:counts[name]??name,children:count}))}/><FormConfirmation confirmation={confirmation} setConfirmation={setConfirmation} expected={preview.confirmation} disabled={apply.isPending}/></>}
      {failure!==undefined&&<Alert className="admin-error" showIcon type="error" message={workspaceError(failure).message} description={workspaceError(failure).requestId&&`Запрос: ${workspaceError(failure).requestId}`}/>}
      <Space wrap className="admin-modal-actions"><Button disabled={apply.isPending||check.isPending} onClick={()=>{setFailure(undefined);setPreview(undefined);if(scope)check.mutate(scope);}}>Обновить предпросмотр</Button><Button disabled={apply.isPending} onClick={close}>Отмена</Button><Button danger type="primary" aria-label="Выполнить операцию" loading={apply.isPending} disabled={!preview||check.isPending||projectMismatch||confirmation!==preview.confirmation} onClick={()=>{setFailure(undefined);apply.mutate();}}>Выполнить операцию</Button></Space>
    </Modal>
  </div>;
}
function FormConfirmation({confirmation,setConfirmation,expected,disabled}:{confirmation:string;setConfirmation:(_value:string)=>void;expected:string;disabled:boolean}){return <div className="admin-confirmation"><Typography.Paragraph>Для подтверждения введите <Typography.Text strong>{expected}</Typography.Text></Typography.Paragraph><Input aria-label="Код подтверждения операции" value={confirmation} disabled={disabled} maxLength={50} autoComplete="off" onChange={event=>setConfirmation(event.target.value)}/></div>;}
