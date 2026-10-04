import { Button, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { projectKey } from '../../workspace/api';
import { typicalApi } from './api';
export default function TemplateBinding({projectId,deviceId}:{projectId:number;deviceId:number}){
  const navigate=useNavigate(),query=useQuery({queryKey:[...projectKey(projectId),'device-template-binding',deviceId],queryFn:({signal})=>typicalApi.binding(projectId,deviceId,signal)});
  if(query.isError)return <Typography.Paragraph type="danger">Привязка шаблона недоступна <Button type="link" size="small" onClick={()=>void query.refetch()}>Повторить</Button></Typography.Paragraph>;
  if(query.isPending)return <Typography.Text type="secondary">Загрузка привязки…</Typography.Text>;
  if(!query.data)return null;
  return <Typography.Paragraph>Шаблон: <Button type="link" className="position-link" onClick={()=>void navigate('/projects/'+projectId+'/typical/'+query.data!.templateId+'?version='+query.data!.versionId)}>{query.data.templateName} · v{query.data.versionNumber}</Button></Typography.Paragraph>;
}
