import { useQuery } from '@tanstack/react-query';
import { Alert, Tag, Typography } from 'antd';
import { Link } from 'react-router-dom';
import { projectKey } from '../../workspace/api';
import { Loading, QueryError } from '../../workspace/QueryState';
import { ioPlacementApi } from './api';
export function SignalConnection({ project, instanceId }: { project: number; instanceId: string }) {
  const query = useQuery({ queryKey: [...projectKey(project), 'io', 'instance-assignment', instanceId], queryFn: ({ signal }) => ioPlacementApi.forInstance(project, instanceId, signal) });
  if (query.isPending) return <Loading />;
  if (query.isError) return <QueryError error={query.error} retry={query.refetch} />;
  return <div className="spaced"><Typography.Title level={5}>Подключение I/O</Typography.Title>{query.data ? <Alert type="info" message={<Link to={'/projects/' + project + '/io/' + query.data.channelId}>{query.data.path.cabinet} / {query.data.path.controller} / {query.data.path.station} / {query.data.path.module} / {query.data.channelLabel}</Link>} description={<><span>Адрес: {query.data.address ?? 'Не задан'}. Режим: {query.data.modeKey}.</span>{query.data.pinned && <Tag color="blue">Закреплено</Tag>}<br /><Typography.Text type="secondary">Изменение природы и интерфейса проверяется по подключению. Для возврата в количественный учёт сначала освободите канал.</Typography.Text></>} /> : <Typography.Paragraph>Канал не назначен. <Link to={'/projects/' + project + '/io?instanceId=' + instanceId}>Выбрать канал</Link></Typography.Paragraph>}</div>;
}
