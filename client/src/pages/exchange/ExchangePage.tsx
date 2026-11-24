import { Tabs, Typography } from 'antd';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useProject } from '../../contexts/ProjectContext';
import ImportWizard from './ImportWizard';
import ImportHistory from './ImportHistory';
import ExportPanel from './ExportPanel';
import { EngineeringExchange } from './EngineeringExchange';
export default function ExchangePage() {
  const { sessionId } = useParams(), [url] = useSearchParams(), navigate = useNavigate();
  const { currentProjectId, currentProject } = useProject();
  const requested = url.get('tab');
  const active = requested && ['export', 'history', 'engineering'].includes(requested) ? requested : 'import';
  return <div className="page exchange-page" data-exchange-tab={active}>
    <div className="page-title">
      <Typography.Title level={3}>Импорт и экспорт</Typography.Title>
      <Typography.Text type="secondary">Обмен данными выбранного проекта</Typography.Text>
    </div>
    <Tabs destroyInactiveTabPane activeKey={active}
      onChange={tab => { void navigate(`/projects/${currentProjectId}/exchange${tab === 'import' ? '' : `?tab=${tab}`}`); }}
      items={[
        { key: 'import', label: 'Импорт', children: <ImportWizard key={sessionId ?? 'new'} sessionId={sessionId} /> },
        { key: 'history', label: 'История импорта', children: <ImportHistory key={currentProjectId} /> },
        { key: 'export', label: 'Экспорт', children: currentProjectId && <ExportPanel key={currentProjectId}
          projectId={currentProjectId} readonly={currentProject?.status === 'archived'} /> },
        { key: 'engineering', label: 'Инженерный обмен', children: currentProjectId && <EngineeringExchange
          key={currentProjectId} project={currentProjectId} /> },
      ]} />
  </div>;
}
