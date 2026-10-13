import { Alert,Card,Descriptions,Space,Table,Tag,Typography } from 'antd';
import { Link } from 'react-router-dom';
import type { WiringCircuitGraph,WiringInstanceGraph,WiringPointDto } from '../../../../server/src/contracts/wiring';
import { pointKindLabels } from '../../../../server/src/contracts/wiring';
import { wireHref } from './api';
export function WiringGraphView({project,graph,url}:{project:number;graph:WiringCircuitGraph;url:URLSearchParams}){
 return <div className="wire-stack"><Typography.Title level={5}>{graph.circuit.label}</Typography.Title><Space wrap><Tag>Независимых участков: {graph.topology.components.length}</Tag><Tag>Незаданных концов: {graph.topology.missingEnds.length}</Tag><Tag>Ответвлений: {graph.topology.branches.length}</Tag>{graph.topology.components.some(item=>item.cyclic)&&<Tag color="orange">Замкнутый участок</Tag>}</Space>
 <Table rowKey="id" size="small" pagination={false} dataSource={graph.connections} scroll={{x:560}} locale={{emptyText:'В цепи нет физических соединений'}} columns={[
  {title:'Соединение',render:(_,row)=><Link to={wireHref(project,'connection',row.id,url)}>{row.kind==='core'?`${row.cableLabel} / ${row.coreLabel}`:row.label??'Перемычка'}</Link>},
  ...(['from','to'] as const).map(side=>({title:side==='from'?'Начало':'Конец',render:(_:unknown,row:typeof graph.connections[number])=>{const point=row[side];return point?<Link className="wire-label" to={wireHref(project,'point',point.id,url)}>{point.ownerLabel??pointKindLabels[point.kind]} / {point.label}</Link>:<Tag color="orange">Неизвестно</Tag>;}})),
 ]}/>
 <Table<WiringPointDto> rowKey="id" size="small" pagination={false} dataSource={graph.points} scroll={{x:480}} columns={[{title:'Контакт',render:(_,row)=><Link to={wireHref(project,'point',row.id,url)}>{row.label}</Link>},{title:'Вид',render:(_,row)=>pointKindLabels[row.kind]},{title:'Владелец',render:(_,row)=>row.kind==='device'?<Link to={`/projects/${project}/devices/${row.deviceId}`}>{row.ownerLabel??'Устройство'}</Link>:row.kind==='channel'?<Link to={`/projects/${project}/io/${row.channelId}`}>{row.ownerLabel??'Канал'}</Link>:row.ownerLabel??'Не задан'}]}/>
 <Typography.Text type="secondary">Показаны только введённые соединения этой цепи. Ответвления и замкнутые участки требуют проверки по электрической схеме.</Typography.Text></div>;
}
const statuses={unclassified:'Природа не определена',not_required:'Физический I/O не требуется',unassigned:'Канал не назначен',no_wiring:'Сигнальная цепь не задана',incomplete:'Путь не подтверждён',matches:'Совпадает с I/O',mismatch:'Расхождение с I/O'};
export function WiringInstanceView({project,graph,url}:{project:number;graph:WiringInstanceGraph;url:URLSearchParams}){
 return <div className="wire-stack"><Alert type={graph.status==='matches'?'success':graph.status==='mismatch'?'error':'info'} message={statuses[graph.status]} description={graph.explanation.map(text=><div key={text}>{text}</div>)} showIcon/>
 <Descriptions column={1} items={[{key:'device',label:'Устройство',children:<Link to={`/projects/${project}/devices/${graph.deviceId}`}>Открыть устройство</Link>},{key:'signal',label:'Отдельный сигнал',children:<Link to={`/projects/${project}/signal-instances/${graph.instanceId}`}>Открыть отдельный сигнал</Link>},{key:'io',label:'Назначение I/O',children:graph.assignedChannelId?<Link to={`/projects/${project}/io/${graph.assignedChannelId}`}>Назначенный канал I/O</Link>:'Канал не назначен'}]}/>
 <Typography.Text>Подтверждённых путей: {graph.paths.length}</Typography.Text>
 {graph.paths.map((path,index)=>{const circuit=graph.circuits.find(item=>item.circuit.id===path.circuitId)!;
  return <Card key={[path.circuitId,path.fromPointId,path.toPointId].join(':')} size="small" title={`Подтверждённый путь ${index+1} · ${circuit.circuit.label}`}><ol aria-label={`Подтверждённый путь ${index+1}`} className="wire-path">{path.pointIds.flatMap((id,step)=>{
   const point=circuit.points.find(item=>item.id===id)!,edge=step<path.connectionIds.length?circuit.connections.find(item=>item.id===path.connectionIds[step]):undefined;
   return [<li key={'point:'+step}><Link className="wire-label" to={wireHref(project,'point',id,url)}>{point.ownerLabel??pointKindLabels[point.kind]} / {point.label}</Link></li>,...(edge?[<li key={'connection:'+step}><Link className="wire-label" to={wireHref(project,'connection',edge.id,url)}>{edge.kind==='core'?`${edge.cableLabel} / ${edge.coreLabel}`:edge.label??'Перемычка'}</Link></li>]:[])];
  })}</ol><Typography.Text type="secondary">Порядок обхода фактических соединений. Он не задаёт электрическое направление сигнала.</Typography.Text></Card>;
 })}
 {graph.circuits.map(item=><WiringGraphView key={item.circuit.id} project={project} graph={item} url={url}/>)}
 </div>;
}
