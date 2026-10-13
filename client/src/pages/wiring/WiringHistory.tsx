import { Button,Table,Tag,Typography } from 'antd';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { wiringEntityLabels,type WiringHistoryInput,type WiringHistoryEvent } from '../../../../server/src/contracts/wiring';
import { projectKey } from '../../workspace/api';
import { QueryError } from '../../workspace/QueryState';
import { wiringApi as api,wireHref } from './api';
const names:Record<string,string>={label:'Обозначение',lengthM:'Длина, м',manufacturer:'Производитель',article:'Артикул',description:'Описание',lengthSource:'Источник длины',kind:'Вид',color:'Цвет',sectionMm2:'Сечение, мм²',sharing:'Общее использование',reason:'Причина',instanceIds:'Отдельные сигналы',connectionIds:'Соединения',fromPointId:'Начальный контакт',toPointId:'Конечный контакт',createdAt:'Создано',updatedAt:'Изменено'};
function values(data:unknown,prefix=''):Array<{field:string;value:string}>{
 if(data===null||data===undefined)return[{field:prefix||'Запись',value:'Отсутствует'}];
 if(typeof data!=='object')return[{field:prefix,value:typeof data==='boolean'?data?'Да':'Нет':String(data)}];
 const entries=Array.isArray(data)?data.map((value,index)=>[String(index+1),value] as const):Object.entries(data);
 return entries.length?entries.flatMap(([key,value])=>values(value,[prefix,names[key]??key].filter(Boolean).join(' / '))):[{field:prefix,value:'Пусто'}];
}
export function WiringHistory({project,params,page,changePage,url}:{project:number;params:WiringHistoryInput;page:number;changePage:(page:number)=>void;url:URLSearchParams}){
 const query=useQuery({queryKey:[...projectKey(project),'wiring','history',params],queryFn:({signal})=>api.history(project,params,signal)});
 if(query.isError)return <QueryError error={query.error} retry={query.refetch}/>;
 return <Table<WiringHistoryEvent> rowKey="id" loading={query.isPending||query.isFetching} dataSource={query.data?.items??[]} scroll={{x:740}} pagination={{current:page,pageSize:25,total:query.data?.total??0,showSizeChanger:false,onChange:changePage}} locale={{emptyText:'Изменений проводки пока нет'}} columns={[
  {title:'Дата',render:(_,row)=>new Date(row.createdAt).toLocaleString('ru-RU')},{title:'Действие',render:(_,row)=>({create:'Создание',update:'Изменение',delete:'Удаление'}[row.action]??row.action)},
  {title:'Объект',render:(_,row)=><div className="wire-label">{wiringEntityLabels[row.entityKind]} · {row.entityPresent?<Link to={wireHref(project,row.entityKind,row.entityId,url)}>{row.labelAtEvent??'Без исторической подписи'}</Link>:<><span>{row.labelAtEvent??'Без исторической подписи'}</span><br/><Tag>Объект удалён</Tag></>}</div>},{title:'Автор (ID)',dataIndex:'actorId'},
 ]} expandable={{expandIcon:({expanded,onExpand,record})=><Button size="small" type="text" aria-label={(expanded?'Скрыть изменения ':'Показать изменения ')+(record.labelAtEvent??record.entityId)} onClick={event=>onExpand(record,event)}>{expanded?'−':'+'}</Button>,expandedRowRender:row=><div className="wire-stack"><Typography.Text type="secondary">Операция: {row.operationId}</Typography.Text><div className="wire-history-fields">{(['before','after'] as const).map(side=><div key={side}><Typography.Title level={5}>{side==='before'?'До':'После'}</Typography.Title><Table size="small" rowKey="field" pagination={false} dataSource={values(row[side])} columns={[{title:'Поле',dataIndex:'field'},{title:'Значение',dataIndex:'value',render:value=><span className="wire-value">{value}</span>}]}/></div>)}</div></div>}}/>;
}
