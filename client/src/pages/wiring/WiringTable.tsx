import { Table,Tag } from 'antd';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type { WiringEntityKind } from '../../../../server/src/contracts/wiring';
import { projectKey } from '../../workspace/api';
import { QueryError } from '../../workspace/QueryState';
import { wiringApi as api,wireHref,wireLabel,type WireRow } from './api';
export function WiringTable({project,kind,params,url,page,changePage,cableId}:{project:number;kind:WiringEntityKind;params:unknown;url:URLSearchParams;page:number;changePage:(page:number)=>void;cableId?:string}){
 const query=useQuery({queryKey:[...projectKey(project),'wiring','list',kind,params,cableId],queryFn:({signal})=>api.list(project,kind,params,signal,cableId)});
 if(query.isError)return <QueryError error={query.error} retry={query.refetch}/>;
 return <Table<WireRow> rowKey="id" loading={query.isPending||query.isFetching} dataSource={query.data?.items??[]} scroll={{x:680}} pagination={{current:page,pageSize:25,total:query.data?.total??0,showSizeChanger:false,onChange:changePage}} locale={{emptyText:'Объекты проводки не найдены'}} columns={[
  {title:'Обозначение',render:(_,row)=><Link className="wire-label" to={wireHref(project,kind,row.id,url)}>{wireLabel(row)}</Link>},
  {title:'Состав и принадлежность',render:(_,row)=>'cores' in row?`Жил: ${row.cores}; соединений: ${row.connections}`:'cableLabel' in row&&kind==='core'?row.cableLabel:'ownerLabel' in row?row.ownerLabel??'Расположение не задано':'connectionIds' in row?`Соединений: ${row.connectionIds.length}; сигналов: ${row.instanceIds.length}`:'points' in row?`Контактов: ${row.points}`:'from' in row?<span className="wire-label">{row.from?.ownerLabel??'Неизвестно'} / {row.from?.label??'Неизвестно'} · {row.to?.ownerLabel??'Неизвестно'} / {row.to?.label??'Неизвестно'}</span>:'—'},
  {title:'Параметры',render:(_,row)=>'lengthM' in row?row.lengthM===null?'Длина неизвестна':`${row.lengthM} м`:'sectionMm2' in row?row.sectionMm2===null?'Сечение неизвестно':`${row.sectionMm2} мм²`:'location' in row?row.location??'Расположение неизвестно':'description' in row?row.description??'—':'—'},
  {title:'Состояние',render:(_,row)=><>{'incompleteConnections' in row&&row.incompleteConnections>0&&<Tag color="orange">Незавершено: {row.incompleteConnections}</Tag>}{'from' in row&&(!row.from||!row.to)&&<Tag color="orange">Конец не указан</Tag>}{'sharing' in row&&row.sharing.kind==='shared'&&<Tag color="blue">Общий проводник</Tag>}</>},
 ]}/>;
}
