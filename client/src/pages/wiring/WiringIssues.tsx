import { Space,Table,Tag,Typography } from 'antd';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type { WiringIssue,WiringIssuesInput } from '../../../../server/src/contracts/wiring';
import { projectKey } from '../../workspace/api';
import { QueryError } from '../../workspace/QueryState';
import { wiringApi as api,wireHref } from './api';
const targets={connection:'Открыть соединение',point:'Открыть контакт',circuit:'Открыть цепь',core:'Открыть жилу',cable:'Открыть кабель',strip:'Открыть клеммник',instance:'Путь сигнала'};
export function WiringIssues({project,params,page,changePage,url}:{project:number;params:WiringIssuesInput;page:number;changePage:(page:number)=>void;url:URLSearchParams}){
 const query=useQuery({queryKey:[...projectKey(project),'wiring','issues',params],queryFn:({signal})=>api.issues(project,params,signal)});
 if(query.isError)return <QueryError error={query.error} retry={query.refetch}/>;
 return <div className="wire-stack">{query.data&&<Typography.Text type="secondary">Контекст проверки: цепей {query.data.context.circuits}, отдельных сигналов {query.data.context.instances}. Проверено {new Date(query.data.generatedAt).toLocaleString('ru-RU')}.</Typography.Text>}
 <Table<WiringIssue> rowKey="id" loading={query.isPending||query.isFetching} dataSource={query.data?.items??[]} scroll={{x:650}} pagination={{current:page,pageSize:25,total:query.data?.total??0,showSizeChanger:false,onChange:changePage}} locale={{emptyText:'В выбранной области проблем не найдено'}} columns={[
  {title:'Уровень',render:(_,row)=><Tag color={row.severity==='error'?'red':row.severity==='warning'?'orange':'blue'}>{row.severity==='error'?'Ошибка':row.severity==='warning'?'Предупреждение':'Наблюдение'}</Tag>},
  {title:'Объяснение',render:(_,row)=><div className="wire-label">{row.message}<br/><Typography.Text type="secondary">{row.labels.filter(Boolean).join(' · ')}</Typography.Text></div>},
  {title:'Проверить',render:(_,row)=><Space direction="vertical"><Link to={wireHref(project,row.target.kind,row.target.id,url)}>{targets[row.target.kind]}</Link>{row.target.kind!=='instance'&&row.instanceIds.map(id=><Link key={id} to={wireHref(project,'instance',id,url)}>Путь сигнала</Link>)}</Space>},
 ]}/></div>;
}
