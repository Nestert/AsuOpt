import { Card, Table, Tag, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { projectKey } from '../../workspace/api';
import { Loading, QueryError } from '../../workspace/QueryState';
import { ioPlacementApi as api } from './api';
import type { ControllerCapacity, IoSummary } from '../../../../server/src/contracts/ioPlacement';
const types = ['AI', 'AO', 'DI', 'DO'] as const;
const rows: Array<{ key: keyof Pick<IoSummary, 'canonicalCounts' | 'detailedCounts' | 'undetailedCounts' | 'physicalCounts' | 'logicalCounts' | 'networkCounts' | 'unclassifiedCounts' | 'unassignedPhysical'>; label: string }> = [
  { key: 'canonicalCounts', label: 'Назначенное количество' }, { key: 'detailedCounts', label: 'Описанные экземпляры' }, { key: 'physicalCounts', label: 'Физические' }, { key: 'unassignedPhysical', label: 'Физические без канала' },
  { key: 'logicalCounts', label: 'Логические' }, { key: 'networkCounts', label: 'Сетевой обмен' }, { key: 'unclassifiedCounts', label: 'Природа не определена' }, { key: 'undetailedCounts', label: 'Остаток без детализации' },
];
export function IoCapacity({ project }: { project: number }) {
  const query = useQuery({ queryKey: [...projectKey(project), 'io', 'summary'], queryFn: ({ signal }) => api.summary(project, signal) });
  if (query.isPending) return <Loading />;
  if (query.isError) return <QueryError error={query.error} retry={query.refetch} />;
  return <div className="io-stack"><Card title="Потребность в I/O"><Table rowKey="key" size="small" pagination={false} dataSource={rows.map(row => ({ ...row, ...query.data[row.key] }))} columns={[{ title: 'Учёт', dataIndex: 'label' }, ...types.map(type => ({ title: type, dataIndex: type }))]} /><Typography.Paragraph type="secondary">Неопределённая природа и остаток без детализации означают неизвестную потребность. Логические и сетевые сигналы не занимают физические каналы.</Typography.Paragraph></Card>
    <Card title="Ёмкость контроллеров"><Table<ControllerCapacity> rowKey="controllerId" pagination={false} scroll={{ x: 950 }} dataSource={query.data.controllers} locale={{ emptyText: 'Контроллеры ещё не созданы' }} columns={[
      { title: 'Контроллер', dataIndex: 'name' }, { title: 'Каналы', dataIndex: 'channels' }, { title: 'Занято', dataIndex: 'occupied' }, { title: 'Свободно', dataIndex: 'free' }, { title: 'Интерфейс неизвестен', dataIndex: 'unknownInterfaces' },
      { title: 'Свободно по типам', render: (_, row) => <>{types.map(type => <div key={type}>{type}: {row.freeByType[type]}</div>)}<Tag>Общие режимы: {row.sharedFree}</Tag></> }, { title: 'Свободные слоты', dataIndex: 'freeSlots' },
      { title: 'Резерв', render: (_, row) => row.requiredReserve ? <>{types.map(type => <div key={type}>{type}: {row.requiredReserve![type]}</div>)}<Tag color={row.reserve.canMeetAll ? 'green' : 'orange'}>{row.reserve.canMeetAll ? 'Достаточно совместно' : 'Недостаточно совместно'}</Tag></> : 'Не задан' },
    ]} expandable={{ expandedRowRender: row => <>{row.assumptions.map((text, index) => <Typography.Paragraph key={index}>{text}</Typography.Paragraph>)}</> }} /><Typography.Paragraph type="secondary">Один канал с несколькими режимами используется один раз. Свободный слот без выбранного модуля не добавляет каналы.</Typography.Paragraph></Card></div>;
}
