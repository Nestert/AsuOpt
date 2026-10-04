import { Card, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Loading, QueryError } from '../../workspace/QueryState';
import { projectKey } from '../../workspace/api';
import { qualityApi } from './api';

export default function QualityOverview({ projectId }: { projectId: number }) {
  const query = useQuery({ queryKey: [...projectKey(projectId), 'quality', 'overview'], queryFn: ({ signal }) => qualityApi.report(projectId, { limit: 1, offset: 0, showExcluded: true }, signal) });
  return <section aria-label="Сводка качества"><Typography.Title level={4}>Качество проектных данных</Typography.Title>
    {query.isPending ? <Loading /> : query.isError ? <QueryError error={query.error} retry={query.refetch} /> : <>
      <div className="overview-cards">{[
        { label: 'Устройства', value: query.data.devices, search: '' },
        { label: 'Не проверены выбранными правилами', value: query.data.devices - query.data.checkedDevices, search: '' },
        { label: 'Ошибки', value: query.data.errors, search: '?severity=error' },
        { label: 'Предупреждения', value: query.data.warnings, search: '?severity=warning' },
      ].map(item => <Card key={item.label}><Link to={`/projects/${projectId}/quality${item.search}`}><span className="eyebrow">{item.label}</span><strong className="metric">{item.value}</strong></Link></Card>)}</div>
      <Typography.Paragraph type="secondary">Активных правил: {query.data.enabledRules}. Проверено {new Date(query.data.checkedAt).toLocaleString('ru-RU')}. Отсутствие проблем относится к этому набору проверок.</Typography.Paragraph>
    </>}
  </section>;
}
