import { Tabs, Typography } from 'antd';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useProject } from '../../contexts/ProjectContext';
import ImportWizard from './ImportWizard';
import ExportPanel from './ExportPanel';
export default function ExchangePage() {
  const {sessionId}=useParams(),[url]=useSearchParams(),navigate=useNavigate(),{currentProjectId,currentProject}=useProject();
  return <div className="page exchange-page"><div className="page-title"><Typography.Title level={3}>Импорт и экспорт</Typography.Title><Typography.Text type="secondary">Обмен данными выбранного проекта</Typography.Text></div><Tabs destroyInactiveTabPane activeKey={url.get('tab')==='export'?'export':'import'} onChange={tab=>{void navigate(`/projects/${currentProjectId}/exchange${tab==='export'?'?tab=export':''}`);}} items={[{key:'import',label:'Импорт',children:<ImportWizard key={sessionId??'new'} sessionId={sessionId}/>},{key:'export',label:'Экспорт',children:currentProjectId&&<ExportPanel key={currentProjectId} projectId={currentProjectId} readonly={currentProject?.status==='archived'}/>}]} /></div>;
}
