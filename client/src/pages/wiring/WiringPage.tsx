import { Alert,Button,Card,Input,Space,Tabs,Typography } from 'antd';
import { Link,useNavigate,useParams,useSearchParams } from 'react-router-dom';
import { z } from 'zod';
import { numericId } from '../../../../server/src/contracts/devices';
import { cableListSchema,cableCoreListSchema,terminalStripListSchema,wiringPointListSchema,wireConnectionListSchema,wiringCircuitListSchema,wiringHistorySchema,wiringIssuesSchema,wiringEntityKindSchema,wiringEntityKinds,type WiringEntityKind } from '../../../../server/src/contracts/wiring';
import { useProject } from '../../contexts/ProjectContext';
import { WiringTree } from './WiringTree';
import { WiringTable } from './WiringTable';
import { WiringCard } from './WiringCard';
import { WiringHistory } from './WiringHistory';
import { WiringIssues } from './WiringIssues';
import { WiringEditor } from './WiringEditor';
import { WiringDelete } from './WiringDelete';
import { WiringExportPanel } from './WiringExportPanel';
import { useIoGuard } from '../ioPlacement/useIoGuard';
import { wireHref,type WireRow } from './api';
import type { WiringEditorKind } from './wiringEditorRequest';
import './wiring.css';
const uuid=z.string().uuid().overwrite(value=>value.toLowerCase());
const urlSchema=z.object({wireTab:z.enum(['cables','cores','strips','points','connections','circuits','issues','history']).default('cables'),wireQ:cableListSchema.shape.q,wirePage:z.coerce.number().int().min(1).max(1000000).default(1),wireCableId:uuid.optional(),wireStripId:uuid.optional(),wireDeviceId:numericId.optional(),wireChannelId:uuid.optional(),wireInstanceId:uuid.optional(),wireCircuitId:uuid.optional(),wireHistoryKind:wiringEntityKindSchema.optional(),wireHistoryId:uuid.optional(),wireExport:z.literal('1').optional(),wireExportMode:z.string().optional(),wireExportFilter:z.string().optional(),wireExportIds:z.string().optional(),wireExportScope:z.string().optional(),wireExportQ:z.string().max(255).optional(),wireExportPage:z.coerce.number().int().min(1).max(1000000).optional(),wireDelete:wiringEntityKindSchema.optional(),wireDeleteId:uuid.optional(),wireEditor:wiringEntityKindSchema.optional(),wireEditId:uuid.optional(),wireRequest:uuid.optional()}).strict();
const kinds={cables:'cable',cores:'core',strips:'strip',points:'point',connections:'connection',circuits:'circuit'} as const;
const labels={cables:'Кабели',cores:'Проводники кабеля',strips:'Клеммники',points:'Точки подключения',connections:'Соединения',circuits:'Цепи',issues:'Проблемы',history:'История'};
export default function WiringPage(){
 const {currentProjectId,currentProject}=useProject(),project=currentProjectId!,[url,setUrl]=useSearchParams(),navigate=useNavigate(),{kind,entityId}=useParams(),guard=useIoGuard('проводки'),readonly=currentProject?.status==='archived'||currentProject?.role==='reader';
 const parsed=urlSchema.safeParse(Object.fromEntries(url)),state=parsed.success?parsed.data:undefined;
 const route=z.object({kind:z.enum([...wiringEntityKinds,'instance']),entityId:uuid}).safeParse({kind,entityId});
 const invalid=!state||(!!state.wireExport&&(!!state.wireEditor||!!state.wireDelete))||(state.wireTab==='cores'&&!state.wireCableId)||((kind!==undefined||entityId!==undefined)&&!route.success)||(!state.wireEditor&&!!state.wireEditId)||(!state.wireEditor&&!state.wireDelete&&!!state.wireRequest)||(!!state.wireDelete!==!!state.wireDeleteId)||(!!state.wireDelete&&!!state.wireEditor)||(state.wireEditor==='core'&&!state.wireEditId&&!state.wireCableId);
 const patch=(changes:Record<string,string|undefined>,reset=true)=>{const next=new URLSearchParams(url);if(reset)next.delete('wirePage');for(const [key,value]of Object.entries(changes))if(value)next.set(key,value);else next.delete(key);setUrl(next);};
 const tab=state?.wireTab??'cables',page=state?.wirePage??1,common={q:state?.wireQ??'',limit:25,offset:(page-1)*25};
 const select=(tab:string,parent?:string)=>patch({wireTab:tab,wireCableId:tab==='cores'?parent:undefined,wireStripId:tab==='points'?parent:undefined,wireHistoryKind:undefined,wireHistoryId:undefined});
 const schemas={cable:cableListSchema,core:cableCoreListSchema,strip:terminalStripListSchema,point:wiringPointListSchema,connection:wireConnectionListSchema,circuit:wiringCircuitListSchema};
 const activeKind=kinds[tab as keyof typeof kinds];
 const rawParams={...common,...(state?.wireDeviceId&&['cable','point','circuit'].includes(activeKind)?{deviceId:state.wireDeviceId}:{}),...(activeKind==='point'&&state?.wireChannelId?{channelId:state.wireChannelId}:{}),...(activeKind==='point'&&state?.wireStripId?{stripId:state.wireStripId}:{}),...(activeKind==='connection'&&state?.wireCircuitId?{circuitId:state.wireCircuitId}:{}),...(activeKind==='circuit'&&state?.wireInstanceId?{instanceId:state.wireInstanceId}:{})};
 const changePage=(page:number)=>patch({wirePage:String(page)},false),close=()=>{void navigate(`/projects/${project}/wiring`+(url.size?'?'+url.toString():''));};
 const edit=(editor:WiringEditorKind,id?:string,parent?:string)=>patch({wireEditor:editor,wireEditId:id,wireRequest:undefined,...(parent?{wireCableId:parent}:{})},false);
 const remove=(kind:WiringEntityKind,id:string)=>patch({wireDelete:kind,wireDeleteId:id,wireRequest:undefined},false);
 const editorUrl=()=>{const next=new URLSearchParams(url);for(const key of ['wireEditor','wireEditId','wireRequest','wireDelete','wireDeleteId'])next.delete(key);return next;};
 const closeEditor=async()=>{const next=editorUrl();await navigate(locationPath()+(next.size?'?'+next.toString():''));};
 const locationPath=()=>route.success?`/projects/${project}/wiring/${route.data.kind}/${route.data.entityId}`:`/projects/${project}/wiring`;
 const saved=async(row:WireRow,kind:WiringEditorKind)=>{await navigate(wireHref(project,kind,row.id,editorUrl()));};
 const removed=async()=>{const next=new URLSearchParams({wireTab:'history',wireHistoryKind:state!.wireDelete!,wireHistoryId:state!.wireDeleteId!});await navigate(`/projects/${project}/wiring?${next.toString()}`);};
 return <div className="page wire-stack"><div className="page-title"><Typography.Title level={3}>Проводка</Typography.Title><Typography.Text type="secondary">Кабели, контакты и фактические пути отдельных сигналов</Typography.Text></div>
 <Space wrap><Link to={`/projects/${project}/signal-instances`}>Отдельные сигналы</Link><Link to={`/projects/${project}/io`}>Размещение I/O</Link>{([['cable','Новый кабель'],['strip','Новый клеммник'],['point','Новая точка подключения'],['connection','Новое соединение'],['circuit','Новая цепь']] as const).map(([kind,label])=><Button key={kind} disabled={readonly||invalid||guard.busy||!!state?.wireEditor||!!state?.wireDelete||!!state?.wireExport} onClick={()=>edit(kind)}>{label}</Button>)}{state?.wireTab==='cores'&&state.wireCableId&&<Button disabled={readonly||guard.busy||!!state.wireEditor||!!state.wireDelete||!!state.wireExport} onClick={()=>edit('core',undefined,state.wireCableId)}>Новый проводник</Button>}<Button disabled={invalid||guard.busy||!!state?.wireEditor||!!state?.wireDelete||!!state?.wireExport} onClick={()=>patch({wireExport:'1'},false)}>Экспорт проводки XLSX</Button></Space>
 {currentProject?.status==='archived'&&<Alert type="info" showIcon message="Архивный проект доступен только для чтения."/>}
 {invalid?<Alert type="error" showIcon message="Некорректные параметры проводки в адресе" action={<Button onClick={()=>{void navigate(`/projects/${project}/wiring`,{replace:true});}}>Сбросить фильтры</Button>}/>:<>
 <Tabs activeKey={tab} onChange={tab=>select(tab,tab==='cores'?state.wireCableId:undefined)} items={Object.entries(labels).filter(([key])=>key!=='cores'||!!state.wireCableId).map(([key,label])=>({key,label}))}/>
 <div className="wire-workspace"><Card><WiringTree project={project} selected={tab==='cores'?'cable:'+state.wireCableId:tab==='points'&&state.wireStripId?'strip:'+state.wireStripId:tab} select={select}/></Card><Card>
 <Space wrap className="wire-filters"><Input.Search key={state.wireQ} aria-label="Поиск проводки" placeholder="Обозначение или объяснение" defaultValue={state.wireQ} maxLength={255} allowClear onSearch={wireQ=>patch({wireQ:wireQ||undefined})}/><Button onClick={()=>patch({wireDeviceId:undefined,wireChannelId:undefined,wireInstanceId:undefined,wireCircuitId:undefined,wireStripId:undefined,wireHistoryKind:undefined,wireHistoryId:undefined})}>Сбросить область</Button></Space>
 {(state.wireDeviceId||state.wireChannelId||state.wireInstanceId||state.wireCircuitId)&&<Typography.Paragraph type="secondary">Область ограничена связанным устройством, каналом, сигналом или цепью.</Typography.Paragraph>}
 {activeKind?<WiringTable key={`${project}:${tab}`} project={project} kind={activeKind as WiringEntityKind} params={schemas[activeKind].parse(rawParams)} cableId={state.wireCableId} url={url} page={page} changePage={changePage}/>:tab==='history'?<WiringHistory project={project} params={wiringHistorySchema.parse({...common,entityKind:state.wireHistoryKind,entityId:state.wireHistoryId})} page={page} changePage={changePage} url={url}/>:<WiringIssues project={project} params={wiringIssuesSchema.parse({...common,deviceId:state.wireDeviceId,instanceId:state.wireInstanceId,circuitId:state.wireCircuitId})} page={page} changePage={changePage} url={url}/>}
 </Card></div>
 {state.wireExport?<WiringExportPanel key={project} project={project} url={url} patch={patch} guard={guard} close={()=>patch({wireExport:undefined},false)}/>:state.wireDelete?<WiringDelete key={`${project}:${state.wireDelete}:${state.wireDeleteId}`} project={project} kind={state.wireDelete} id={state.wireDeleteId!} readonly={readonly} requestKey={state.wireRequest??null} guard={guard} address={key=>patch({wireRequest:key},false)} onRemoved={removed} close={closeEditor}/>:state.wireEditor?<WiringEditor key={`${project}:${state.wireEditor}:${state.wireEditId??'new'}`} project={project} kind={state.wireEditor} id={state.wireEditId} parentId={state.wireCableId} readonly={readonly} requestKey={state.wireRequest??null} guard={guard} address={key=>patch({wireRequest:key},false)} onSaved={saved} close={closeEditor}/>:route.success&&<WiringCard key={`${project}:${kind}:${entityId}`} project={project} kind={route.data.kind} id={route.data.entityId} url={url} close={close} readonly={readonly} edit={edit} remove={remove}/>}</>}
 </div>;
}
