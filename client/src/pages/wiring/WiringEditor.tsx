import { useCallback,useEffect,useRef,useState } from 'react';
import { Alert,Button,Descriptions,Form,Input,InputNumber,Modal,Select,Space,Typography } from 'antd';
import { useMutation,useQuery,useQueryClient } from '@tanstack/react-query';
import { conductorKindLabels,pointKindLabels,wiringEntityLabels } from '../../../../server/src/contracts/wiring';
import { projectKey,workspaceError } from '../../workspace/api';
import { Loading,QueryError } from '../../workspace/QueryState';
import { schemaErrors,serverFormErrors } from '../ioPlacement/editorHelpers';
import type { IoGuard } from '../ioPlacement/useIoGuard';
import { wiringApi as api,type WireRow } from './api';
import { WiringOwnerFields } from './WiringOwnerFields';
import type { ReferenceId } from './WiringReference';
import { wiringEditorRequest,wiringOwnerFields,type WiringEditorKind } from './wiringEditorRequest';
import { readWiringWrite,saveWiringWrite,forgetWiringWrite,type WiringWriteRequest } from './wiringWriteState';
type Row=WireRow;
async function apply(project:number,request:WiringWriteRequest):Promise<Row>{
 switch(request.kind){
  case 'cable':return request.action==='create'?api.createCable(project,request.body):api.updateCable(project,request.id,request.body);
  case 'core':return request.action==='create'?api.createCore(project,request.parentId,request.body):api.updateCore(project,request.id,request.body);
  case 'strip':return request.action==='create'?api.createStrip(project,request.body):api.updateStrip(project,request.id,request.body);
  case 'point':return request.action==='create'?api.createPoint(project,request.body):api.updatePoint(project,request.id,request.body);
  case 'connection':return request.action==='create'?api.createConnection(project,request.body):api.updateConnection(project,request.id,request.body);
  case 'circuit':return request.action==='create'?api.createCircuit(project,request.body):api.updateCircuit(project,request.id,request.body);
 }
}
export function WiringEditor({project,kind,id,parentId,readonly,requestKey,guard,address,onSaved,close}:{project:number;kind:WiringEditorKind;id?:string;parentId?:string;readonly:boolean;requestKey:string|null;guard:IoGuard;address:(key:string)=>void;onSaved:(row:Row,kind:WiringEditorKind)=>Promise<void>;close:()=>Promise<void>}){
 const [form]=Form.useForm(),[snapshot,setSnapshot]=useState<Row>(),[failure,setFailure]=useState<string>(),[queued,setQueued]=useState<WiringWriteRequest>(),mounted=useRef(true),sending=useRef(false),client=useQueryClient();
 const [references,setReferences]=useState<Record<string,{value:ReferenceId|null;ready:boolean}>>({});
 const values=Form.useWatch(values=>values,{form,preserve:true}) as Record<string,unknown>|undefined;
 const referenceStatus=useCallback((field:string,value:ReferenceId|null,ready:boolean)=>setReferences(previous=>previous[field]?.value===value&&previous[field]?.ready===ready?previous:{...previous,[field]:{value,ready}}),[]);
 const saved=readWiringWrite(project,requestKey),request=saved.request;
 const wrongTarget=!!request&&(request.kind!==kind||request.action!==(id?'patch':'create')||(request.action==='patch'&&request.id!==id)||(request.kind==='core'&&request.action==='create'&&request.parentId!==parentId));
 const issue=saved.issue??(wrongTarget?'Сохранённый запрос относится к другому объекту. Изменения заблокированы.':undefined);
 const detail=useQuery({queryKey:[...projectKey(project),'wiring','editor',kind,id],queryFn:({signal})=>api.get(project,kind,id!,signal),enabled:!!id&&!request&&!issue,staleTime:0,refetchOnMount:'always'});
 const parent=useQuery({queryKey:[...projectKey(project),'wiring','entity','cable',parentId],queryFn:({signal})=>api.get(project,'cable',parentId!,signal),enabled:kind==='core'&&!id&&!!parentId&&!request&&!issue});
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 useEffect(()=>{if(detail.data&&!detail.isFetching&&!detail.isError&&!snapshot&&!request){setSnapshot(detail.data);form.setFieldsValue(detail.data);}},[detail.data,detail.isFetching,detail.isError,snapshot,request,form]);
 const hasRequest=!!request||!!issue;
 const setDirty=guard.setDirty;
 useEffect(()=>{if(hasRequest)setDirty(true);},[hasRequest,setDirty]);
 const save=useMutation({mutationFn:(input:WiringWriteRequest)=>apply(project,input),onSuccess:async(row,input)=>{
  if(!mounted.current)return;
  await client.invalidateQueries({queryKey:projectKey(project)});if(!mounted.current)return;
  guard.complete();await onSaved(row,kind);forgetWiringWrite(project,input.body.requestKey);sending.current=false;
 },onError:error=>{if(!mounted.current)return;sending.current=false;guard.end();guard.setDirty(true);setFailure(serverFormErrors(form,error));}});
 useEffect(()=>{if(!queued||queued.body.requestKey!==requestKey||sending.current)return;const input=queued;sending.current=true;setQueued(undefined);save.mutate(input);},[queued,requestKey,save]);
 const submit=(values:Record<string,unknown>)=>{
  if(readonly||guard.busy||request||issue||(id&&!snapshot)||(kind==='core'&&!id&&!parent.data))return;
  if(wiringOwnerFields(kind,values,!!id).some(field=>values[field]!=null&&(references[field]?.value!==values[field]||!references[field]?.ready))){setFailure('Выбранный владелец ещё не подтверждён. Дождитесь загрузки или повторите проверку ссылки.');return;}
  const key=crypto.randomUUID();let input:WiringWriteRequest;
  try{input=wiringEditorRequest(project,kind,values,key,snapshot,parentId);}catch(error){if(error&&typeof error==='object'&&'issues' in error){const issues=error.issues as ReadonlyArray<{path:readonly PropertyKey[];message:string}>;schemaErrors(form,{issues:issues.map(issue=>({...issue,path:['content','changes'].includes(String(issue.path[0]))?issue.path.slice(1):issue.path}))});}setFailure('Проверьте поля проводки');return;}
  try{input=saveWiringWrite(project,input);}catch(error){setFailure(workspaceError(error).message);return;}
  setFailure(undefined);guard.complete(()=>address(key));guard.setDirty(true);guard.begin();setQueued(input);
 };
 const retry=()=>{if(guard.busy||sending.current||!request||issue)return;setFailure(undefined);sending.current=true;guard.begin();save.mutate(request);};
 const cancel=()=>guard.leave(()=>{void close().then(()=>{if(request)forgetWiringWrite(project,request.body.requestKey);});},hasRequest?{title:'Закрыть запрос проводки?',content:'Закрытие не отменяет изменения, уже принятые сервером. Перед новым изменением проверьте объект и его историю.',okText:'Закрыть запрос',cancelText:'Вернуться к запросу'}:undefined);
 const locked=readonly||guard.busy||hasRequest;
 const ownersPending=wiringOwnerFields(kind,values??{},!!id).some(field=>values?.[field]!=null&&(references[field]?.value!==values[field]||!references[field]?.ready));
 const fieldLabels:Record<string,string>={label:'Обозначение',manufacturer:'Производитель',article:'Артикул',description:'Описание',lengthM:'Длина, м',lengthSource:'Источник длины',kind:kind==='point'?'Вид точки':'Вид проводника',color:'Цвет',sectionMm2:'Сечение, мм²',cabinetId:'Шкаф',location:'Расположение',deviceId:'Устройство',channelId:'Канал',stripId:'Клеммник'};
 const summary=request?(request.action==='create'?request.body.content:request.body.changes):undefined;
 return <Modal open title={(id?'Изменить · ':'Создать · ')+wiringEntityLabels[kind]} width={820} className="wire-card" maskClosable={false} closable={!guard.busy} keyboard={!guard.busy} onCancel={cancel} footer={null}>
 <div className="wire-stack">
 {readonly&&<Alert type="info" showIcon message="Архив: новые изменения запрещены. Доступен повтор ранее отправленного запроса."/>}
 {issue&&<Alert type="error" showIcon message={issue}/>}
 {request&&!issue&&<Alert type="warning" showIcon message="Запрос проводки ещё не подтверждён" description="Повтор восстанавливает результат с тем же ключом, объектом и значениями. Поля заблокированы до результата или явной отмены."/>}
 {failure&&<Alert type="error" showIcon message={failure}/>}
 {ownersPending&&!hasRequest&&<Alert type="warning" showIcon message="Выбранный владелец ещё не подтверждён. Дождитесь загрузки или повторите проверку ссылки."/>}
 {id&&!request&&!issue&&detail.isError?<QueryError error={detail.error} retry={detail.refetch}/>:id&&!snapshot&&!hasRequest?<Loading/>:<>
 {kind==='core'&&<Typography.Paragraph>Проводник принадлежит выбранному кабелю. Связь с кабелем сохраняется при редактировании.</Typography.Paragraph>}
 {kind==='core'&&(snapshot&&'cableLabel' in snapshot?<Typography.Paragraph>Кабель: {snapshot.cableLabel}</Typography.Paragraph>:!id&&!hasRequest?parent.isError?<QueryError error={parent.error} retry={parent.refetch}/>:parent.data?<Typography.Paragraph>Кабель: {parent.data.label}</Typography.Paragraph>:<Loading/>:null)}
 {summary&&!issue&&<Descriptions column={1} size="small" items={Object.entries(summary).map(([key,value])=>({key,label:fieldLabels[key]??key,children:<span className="wire-value">{value===null?'Не задано':key==='kind'?(kind==='point'?pointKindLabels[value as keyof typeof pointKindLabels]:conductorKindLabels[value as keyof typeof conductorKindLabels]):String(value)}</span>}))}/>}
 {(!request||request.action==='create'||snapshot)&&<Form form={form} layout="vertical" disabled={locked||(kind==='core'&&!id&&!parent.data)} initialValues={{label:'',kind:kind==='core'?'core':undefined,lengthM:null,sectionMm2:null,...(request?.action==='create'?request.body.content:request?.body.changes??{})}} onValuesChange={()=>{guard.setDirty(true);setFailure(undefined);}} onFinish={submit}>
 {kind==='strip'||kind==='point'?<WiringOwnerFields project={project} kind={kind} snapshot={snapshot} onStatus={referenceStatus}/>:<>
 <Form.Item name="label" label={kind==='cable'?'Обозначение кабеля':'Метка проводника'} rules={[{required:true,whitespace:true,message:'Введите обозначение'}]}><Input aria-label={kind==='cable'?'Обозначение кабеля':'Метка проводника'} maxLength={kind==='cable'?255:64}/></Form.Item>
 {kind==='cable'?<>
 <Form.Item name="manufacturer" label="Производитель"><Input aria-label="Производитель кабеля" maxLength={255}/></Form.Item>
 <Form.Item name="article" label="Артикул"><Input aria-label="Артикул кабеля" maxLength={255}/></Form.Item>
 <Form.Item name="lengthM" label="Длина, м" extra="Пустое поле означает неизвестную длину. Ноль сохраняется как ноль."><InputNumber aria-label="Длина кабеля" min={0} style={{width:'100%'}}/></Form.Item>
 <Form.Item name="lengthSource" label="Источник длины"><Input.TextArea aria-label="Источник длины кабеля" maxLength={10000}/></Form.Item>
 </>:<>
 <Form.Item name="kind" label="Вид проводника"><Select aria-label="Вид проводника" options={Object.entries(conductorKindLabels).map(([value,label])=>({value,label}))}/></Form.Item>
 <Form.Item name="color" label="Цвет"><Input aria-label="Цвет проводника" maxLength={255}/></Form.Item>
 <Form.Item name="sectionMm2" label="Сечение, мм²" extra="Пустое поле означает неизвестное сечение. Известное значение должно быть положительным."><InputNumber aria-label="Сечение проводника" style={{width:'100%'}}/></Form.Item>
 </>}
 </>}
 <Form.Item name="description" label="Описание"><Input.TextArea aria-label="Описание проводки" maxLength={10000} rows={3}/></Form.Item>
 </Form>}
 </>}
 <Space wrap>{request&&!issue?<Button type="primary" loading={guard.busy} disabled={guard.busy} onClick={retry}>Восстановить результат проводки</Button>:<Button type="primary" loading={guard.busy} disabled={locked||ownersPending||(!!id&&!snapshot)||(kind==='core'&&!id&&!parent.data)} onClick={()=>form.submit()}>Сохранить</Button>}<Button disabled={guard.busy} onClick={cancel}>Отмена</Button></Space>
 </div></Modal>;
}
