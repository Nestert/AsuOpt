import { useState } from 'react';
import { Alert, Badge, Button, Card, Checkbox, List, Space, Tag, Typography } from 'antd';
import { BellOutlined } from '@ant-design/icons';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { jobNotificationListSchema, jobResultPath, jobStateLabels } from '../../../../server/src/contracts/jobs';
import { useAuth } from '../../contexts/AuthContext';
import { useProject } from '../../contexts/ProjectContext';
import { workspaceError } from '../../workspace/api';
import { QueryError } from '../../workspace/QueryState';
import { jobsApi } from './api';
const key=(project:number,user?:number)=>['project',project,'job-notifications',user]as const;
export function JobNotificationBell({project}:{project:number}){
  const {user}=useAuth(),navigate=useNavigate();
  const query=useQuery({queryKey:[...key(project,user?.id),'bell'],queryFn:({signal})=>jobsApi.notifications(project,jobNotificationListSchema.parse({limit:1}),signal),refetchInterval:5000});
  return <Badge count={query.isError?'!':query.data?.unread} overflowCount={99}><Button aria-label="Уведомления заданий" title={query.isError?'Не удалось загрузить уведомления':'Уведомления заданий'} icon={<BellOutlined/>} onClick={()=>{void navigate(`/projects/${project}/jobs?tab=notifications`);}}/></Badge>;
}
export default function JobNotifications(){
  const {currentProjectId,currentProject}=useProject(),project=currentProjectId!,archived=currentProject?.status==='archived',{user}=useAuth(),client=useQueryClient(),[url]=useSearchParams(),navigate=useNavigate(),[error,setError]=useState<string>();
  const page=Math.max(1,Math.min(1601,Number(url.get('page'))||1)),unread=url.get('unread')==='true',input=jobNotificationListSchema.parse({limit:25,offset:(page-1)*25,unreadOnly:String(unread)});
  const query=useQuery({queryKey:[...key(project,user?.id),input],queryFn:({signal})=>jobsApi.notifications(project,input,signal),refetchInterval:5000});
  const read=useMutation({mutationFn:(id:number)=>jobsApi.read(project,id),onSuccess:async()=>{setError(undefined);await client.invalidateQueries({queryKey:key(project,user?.id)});},onError:error=>setError(workspaceError(error).message)});
  const change=(field:string,value:string)=>{const next=new URLSearchParams(url);next.set(field,value);if(field!=='page')next.delete('page');void navigate({search:next.toString()});};
  return <Card title={<Space>Результаты ваших заданий<Tag>Непрочитано: {query.isError?'недоступно':query.data?.unread??'…'}</Tag></Space>}><Checkbox checked={unread} onChange={event=>change('unread',String(event.target.checked))}>Только непрочитанные</Checkbox>{error&&<Alert type="error" showIcon closable onClose={()=>setError(undefined)} message={error}/>}{query.isError?<QueryError error={query.error} retry={query.refetch}/>:<List loading={query.isPending} dataSource={query.data?.items??[]} pagination={{current:page,pageSize:25,total:query.data?.total??0,showSizeChanger:false,onChange:page=>change('page',String(page))}} renderItem={row=><List.Item actions={[<Space key="actions" wrap>{row.target&&<Link to={jobResultPath(project,row.target)}>Открыть результат</Link>}{!row.readAt&&<Button size="small" disabled={archived||read.isPending} onClick={()=>read.mutate(row.id)}>Прочитано</Button>}<Link to={`/projects/${project}/jobs/${row.jobId}`}>Задание</Link></Space>]}><List.Item.Meta title={<Space wrap><Typography.Text strong={!row.readAt}>{row.title}</Typography.Text><Tag>{jobStateLabels[row.status]}</Tag></Space>} description={new Date(row.createdAt).toLocaleString('ru-RU')}/></List.Item>}/>}</Card>;
}
