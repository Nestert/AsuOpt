import { useEffect,useRef,useState } from 'react';
import { Alert,Button,Descriptions,Input,Modal,Space,Typography } from 'antd';
import { Link } from 'react-router-dom';
import { useMutation,useQuery,useQueryClient } from '@tanstack/react-query';
import { wiringDeleteApplySchema,wiringEntityLabels,type WiringDeletePreview,type WiringEntityKind } from '../../../../server/src/contracts/wiring';
import { projectKey,workspaceError } from '../../workspace/api';
import { Loading,QueryError } from '../../workspace/QueryState';
import type { IoGuard } from '../ioPlacement/useIoGuard';
import { wiringApi as api,wireHref,wireLabel,type WireRow } from './api';
import { readWiringDelete,saveWiringDelete,forgetWiringDelete,type WiringDeleteRequest } from './wiringDeleteState';
const confirmation='УДАЛИТЬ ОБЪЕКТ ПРОВОДКИ';
export function WiringDelete({project,kind,id,readonly,requestKey,guard,address,onRemoved,close}:{project:number;kind:WiringEntityKind;id:string;readonly:boolean;requestKey:string|null;guard:IoGuard;address:(key:string)=>void;onRemoved:()=>Promise<void>;close:()=>Promise<void>}){
 const [snapshot,setSnapshot]=useState<WireRow>(),[plan,setPlan]=useState<WiringDeletePreview>(),[text,setText]=useState(''),[failure,setFailure]=useState<string>(),[queued,setQueued]=useState<WiringDeleteRequest>();
 const mounted=useRef(true),sending=useRef(false),previewAbort=useRef<AbortController|undefined>(undefined),client=useQueryClient();
 const saved=readWiringDelete(project,requestKey),request=saved.request;
 const issue=saved.issue??(request&&(request.kind!==kind||request.id!==id)?'Сохранённый запрос относится к другому объекту. Удаление заблокировано.':undefined),hasRequest=!!request||!!issue;
 const detail=useQuery({queryKey:[...projectKey(project),'wiring','delete',kind,id],queryFn:({signal})=>api.get(project,kind,id,signal),enabled:!hasRequest,staleTime:0,refetchOnMount:'always'});
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;previewAbort.current?.abort();};},[]);
 useEffect(()=>{if(detail.data&&!detail.isFetching&&!detail.isError&&!snapshot&&!hasRequest)setSnapshot(detail.data);},[detail.data,detail.isFetching,detail.isError,snapshot,hasRequest]);
 const setDirty=guard.setDirty;useEffect(()=>{if(hasRequest)setDirty(true);},[hasRequest,setDirty]);
 const preview=useMutation({mutationFn:async()=>{
  const controller=new AbortController();previewAbort.current=controller;
  const value=await api.removePreview(project,kind,id,{expectedUpdatedAt:snapshot!.updatedAt},controller.signal);
  if(value.entityKind!==kind||value.entityId!==id||value.expectedUpdatedAt!==snapshot!.updatedAt)throw new Error('Предпросмотр относится к другому объекту или версии. Закройте окно и повторите проверку.');
  return value;
 },onSuccess:value=>{if(!mounted.current)return;setPlan(value);guard.end();},onError:error=>{if(!mounted.current)return;guard.end();setFailure(workspaceError(error).message);}});
 const apply=useMutation({mutationFn:async(input:WiringDeleteRequest)=>{const result=await api.remove(project,input.kind,input.id,input.body);if(result.removedId!==input.id)throw new Error('Ответ удаления относится к другому объекту. Восстановите результат запроса.');return result;},onSuccess:async(_result,input)=>{
  if(!mounted.current)return;await client.invalidateQueries({queryKey:projectKey(project)});if(!mounted.current)return;
  guard.complete();await onRemoved();forgetWiringDelete(project,input.body.requestKey);sending.current=false;
 },onError:error=>{if(!mounted.current)return;sending.current=false;guard.end();guard.setDirty(true);setFailure(workspaceError(error).message);}});
 useEffect(()=>{if(!queued||queued.body.requestKey!==requestKey||sending.current)return;const input=queued;sending.current=true;setQueued(undefined);apply.mutate(input);},[queued,requestKey,apply]);
 const check=()=>{if(readonly||guard.busy||hasRequest||!snapshot)return;setPlan(undefined);setText('');setFailure(undefined);guard.begin();preview.mutate();};
 const submit=()=>{
  if(readonly||guard.busy||hasRequest||!plan?.allowed||text!==confirmation)return;
  let input:WiringDeleteRequest;
  try{input=saveWiringDelete(project,{projectId:project,kind,id,action:'remove',body:wiringDeleteApplySchema.parse({expectedUpdatedAt:plan.expectedUpdatedAt,previewToken:plan.previewToken,confirmation:text,requestKey:crypto.randomUUID()})});}
  catch(error){setFailure(workspaceError(error).message);return;}
  setFailure(undefined);guard.complete(()=>address(input.body.requestKey));guard.setDirty(true);guard.begin();setQueued(input);
 };
 const retry=()=>{if(guard.busy||sending.current||!request||issue)return;setFailure(undefined);sending.current=true;guard.begin();apply.mutate(request);};
 const cancel=()=>guard.leave(()=>{void close().then(()=>{if(request)forgetWiringDelete(project,request.body.requestKey);});},hasRequest?{title:'Закрыть запрос удаления?',content:'Закрытие не отменяет удаление, уже принятое сервером. Перед новым действием проверьте объект и его историю.',okText:'Закрыть запрос',cancelText:'Вернуться к запросу'}:undefined);
 return <Modal open width={820} className="wire-card" title={'Удалить · '+wiringEntityLabels[kind]} maskClosable={false} closable={!guard.busy} keyboard={!guard.busy} onCancel={cancel} footer={null}><div className="wire-stack">
 {readonly&&<Alert type="info" showIcon message="Архив: новое удаление запрещено. Доступен повтор ранее отправленного запроса."/>}
 {issue&&<Alert type="error" showIcon message={issue}/>}{failure&&<Alert type="error" showIcon message={failure}/>}
 {request&&!issue&&<><Alert type="warning" showIcon message="Результат удаления ещё не подтверждён" description="Повтор восстанавливает результат с прежним ключом, объектом и предпросмотром. Объект уже мог быть удалён."/><Typography.Paragraph className="wire-value">{wiringEntityLabels[request.kind]} · {request.id}</Typography.Paragraph></>}
 {!hasRequest&&(detail.isError?<QueryError error={detail.error} retry={detail.refetch}/>:!snapshot?<Loading/>:<><Typography.Title level={5} className="wire-label">{wireLabel(snapshot)}</Typography.Title><Typography.Paragraph>Проверьте зависимости перед удалением. Сервер повторно проверит их при подтверждении.</Typography.Paragraph><Button disabled={readonly||guard.busy} loading={preview.isPending} onClick={check}>Проверить удаление</Button></>)}
 {plan&&!hasRequest&&<><Alert type={plan.allowed?'warning':'error'} showIcon message={plan.allowed?'Предпросмотр удаления':'Удаление запрещено'} description={<ul>{plan.explanation.map((line,index)=><li key={index}>{line}</li>)}</ul>}/><Typography.Text>Связанные объекты и зависимости</Typography.Text><Descriptions column={1} size="small" items={Object.entries(plan.affected).map(([key,value])=>({key,label:wiringEntityLabels[key as WiringEntityKind],children:value}))}/>{plan.affectedCircuitIds.length>0&&<details><summary>Затронутые цепи: {plan.affectedCircuitIds.length}</summary><ul>{plan.affectedCircuitIds.map(id=><li key={id}><Link to={wireHref(project,'circuit',id,new URLSearchParams())}>{id}</Link></li>)}</ul></details>}{plan.allowed&&<><label htmlFor="wire-delete-confirm">Введите «{confirmation}»</label><Input id="wire-delete-confirm" aria-label="Подтверждение удаления" value={text} disabled={readonly||guard.busy} onChange={event=>{setText(event.target.value);guard.setDirty(true);}}/></>}</>}
 <Space wrap>{request&&!issue?<Button danger type="primary" disabled={guard.busy} loading={apply.isPending} onClick={retry}>Восстановить результат удаления</Button>:plan?.allowed&&!hasRequest&&<Button danger type="primary" disabled={readonly||guard.busy||text!==confirmation} loading={apply.isPending} onClick={submit}>Подтвердить удаление проводки</Button>}<Button disabled={guard.busy} onClick={cancel}>Отмена</Button></Space>
 </div></Modal>;
}
