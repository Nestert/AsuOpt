import { Button,Descriptions,Modal,Space,Tag,Typography } from 'antd';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { conductorKindLabels,circuitKindLabels,pointKindLabels,wiringEntityLabels,type WiringEntityKind } from '../../../../server/src/contracts/wiring';
import { projectKey } from '../../workspace/api';
import { Loading,QueryError } from '../../workspace/QueryState';
import { wiringApi as api,wireHref,wireLabel } from './api';
import { WiringTable } from './WiringTable';
import { WiringGraphView,WiringInstanceView } from './WiringGraphView';
import { useState } from 'react';
import type { WiringEditorKind } from './wiringEditorRequest';
function CircuitGraph({project,id,url}:{project:number;id:string;url:URLSearchParams}){
 const query=useQuery({queryKey:[...projectKey(project),'wiring','graph','circuit',id],queryFn:({signal})=>api.circuit(project,id,signal)});
 return query.isError?<QueryError error={query.error} retry={query.refetch}/>:query.isPending?<Loading/>:<WiringGraphView project={project} graph={query.data} url={url}/>;
}
function InstanceCard({project,id,url,close}:{project:number;id:string;url:URLSearchParams;close:()=>void}){
 const query=useQuery({queryKey:[...projectKey(project),'wiring','graph','instance',id],queryFn:({signal})=>api.instance(project,id,signal)});
 return <Modal open width={1060} className="wire-card" title="Путь отдельного сигнала" onCancel={close} footer={<Button onClick={close}>Закрыть карточку</Button>}>{query.isError?<QueryError error={query.error} retry={query.refetch}/>:query.isPending?<Loading/>:<WiringInstanceView project={project} graph={query.data} url={url}/>}</Modal>;
}
function EntityCard({project,kind,id,url,close,readonly,edit,remove}:{project:number;kind:WiringEntityKind;id:string;url:URLSearchParams;close:()=>void;readonly?:boolean;edit?:(kind:WiringEditorKind,id?:string,parent?:string)=>void;remove?:(kind:WiringEntityKind,id:string)=>void}){
 const query=useQuery({queryKey:[...projectKey(project),'wiring','entity',kind,id],queryFn:({signal})=>api.get(project,kind,id,signal)}),[page,setPage]=useState(1),data=query.data;
 const historyUrl=new URLSearchParams(url);historyUrl.set('wireTab','history');historyUrl.set('wireHistoryKind',kind);historyUrl.set('wireHistoryId',id);historyUrl.delete('wireQ');historyUrl.delete('wirePage');
 const fields=data?[
  {key:'description',label:'Описание',children:data.description??'Не задано'},
  ...('manufacturer' in data?[{key:'manufacturer',label:'Производитель',children:data.manufacturer??'Не задан'},{key:'article',label:'Артикул',children:data.article??'Не задан'},{key:'length',label:'Длина',children:data.lengthM===null?'Неизвестно':`${data.lengthM} м`},{key:'source',label:'Источник длины',children:data.lengthSource??'Не задан'}]:[]),
  ...('color' in data?[{key:'type',label:'Проводник',children:conductorKindLabels[data.kind]},{key:'color',label:'Цвет',children:data.color??'Неизвестно'},{key:'section',label:'Сечение',children:data.sectionMm2===null?'Неизвестно':`${data.sectionMm2} мм²`},{key:'cable',label:'Кабель',children:<Link to={wireHref(project,'cable',data.cableId,url)}>{data.cableLabel}</Link>}]:[]),
  ...('cabinetName' in data?[{key:'cabinet',label:'Шкаф',children:data.cabinetName??'Не указан'},{key:'location',label:'Расположение',children:data.location??'Не указано'}]:[]),
  ...('ownerLabel' in data?[{key:'type',label:'Вид контакта',children:pointKindLabels[data.kind]},{key:'owner',label:'Владелец',children:data.kind==='device'?<Link to={`/projects/${project}/devices/${data.deviceId}`}>{data.ownerLabel??'Устройство'}</Link>:data.kind==='channel'?<Link to={`/projects/${project}/io/${data.channelId}`}>{data.ownerLabel??'Канал'}</Link>:data.kind==='terminal'?<Link to={wireHref(project,'strip',data.stripId,url)}>{data.ownerLabel??'Клеммник'}</Link>:data.ownerLabel??'Не указан'}]:[]),
  ...('sharing' in data?[{key:'sharing',label:'Использование',children:data.sharing.kind==='shared'?data.sharing.reason:'Одна цепь'},...(['from','to'] as const).map(side=>({key:side,label:side==='from'?'Начало':'Конец',children:data[side]?<Link className="wire-label" to={wireHref(project,'point',data[side]!.id,url)}>{data[side]!.ownerLabel??pointKindLabels[data[side]!.kind]} / {data[side]!.label}</Link>:<Tag color="orange">Неизвестно</Tag>})),{key:'conductor',label:'Проводник',children:data.kind==='core'?<Link to={wireHref(project,'core',data.coreId,url)}>{data.cableLabel} / {data.coreLabel}</Link>:'Перемычка'}]:[]),
  ...('instanceIds' in data?[{key:'kind',label:'Назначение цепи',children:circuitKindLabels[data.kind]},{key:'instances',label:'Отдельные сигналы',children:<Space wrap>{data.instanceIds.length?data.instanceIds.map(id=><Link key={id} to={wireHref(project,'instance',id,url)}>Путь сигнала</Link>):'Не связаны'}</Space>}]:[]),
 ]:[];
 return <Modal open width={1060} className="wire-card" title="Карточка объекта проводки" onCancel={close} footer={<Button onClick={close}>Закрыть карточку</Button>}>
 {query.isError?<QueryError error={query.error} retry={query.refetch}/>:query.isPending?<Loading/>:data&&<div className="wire-stack"><Tag className="wire-kind">{wiringEntityLabels[kind]}</Tag><Typography.Title className="wire-label" level={4}>{wireLabel(data)}</Typography.Title><Descriptions column={{xs:1,sm:2,md:2,lg:2,xl:2,xxl:2}} items={fields}/>
 <Link to={`/projects/${project}/wiring?${historyUrl.toString()}`}>История этого объекта</Link>
 {edit&&<Space wrap><Button disabled={readonly} onClick={()=>edit(kind,id)}>Изменить {({cable:'кабель',core:'проводник',strip:'клеммник',point:'точку подключения',connection:'соединение',circuit:'цепь'})[kind]}</Button>{kind==='cable'&&<Button disabled={readonly} onClick={()=>edit('core',undefined,id)}>Добавить проводник</Button>}</Space>}
 {remove&&<Button danger disabled={readonly} onClick={()=>remove(kind,id)}>Удалить объект проводки</Button>}
 {kind==='cable'&&<><Typography.Title level={5}>Проводники кабеля</Typography.Title><WiringTable project={project} kind="core" cableId={id} params={{q:'',limit:25,offset:(page-1)*25}} url={url} page={page} changePage={setPage}/></>}
 {kind==='strip'&&<><Typography.Title level={5}>Контакты клеммника</Typography.Title><WiringTable project={project} kind="point" params={{q:'',limit:25,offset:(page-1)*25,stripId:id}} url={url} page={page} changePage={setPage}/></>}
 {kind==='circuit'&&<CircuitGraph project={project} id={id} url={url}/>}</div>}
 </Modal>;
}
export function WiringCard(props:{project:number;kind:WiringEntityKind|'instance';id:string;url:URLSearchParams;close:()=>void;readonly?:boolean;edit?:(kind:WiringEditorKind,id?:string,parent?:string)=>void;remove?:(kind:WiringEntityKind,id:string)=>void}){
 return props.kind==='instance'?<InstanceCard {...props}/>:<EntityCard {...props} kind={props.kind}/>;
}
