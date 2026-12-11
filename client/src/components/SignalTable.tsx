import { Table, Button, Alert, Spin } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { ReloadOutlined } from '@ant-design/icons';
import { deviceTypeSignalService } from '../services/api';
import { DeviceTypeSignal } from '../interfaces/DeviceTypeSignal';

const columns = [
  { title: 'Тип устройства', dataIndex: 'deviceType' },
  { title: 'Устройств', dataIndex: 'deviceCount', render: (count?: number) => count ?? '—' },
  ...['AI', 'AO', 'DI', 'DO'].map((type) => ({ title: type, dataIndex: type.toLowerCase() + 'Count' })),
  {
    title: 'Всего',
    key: 'total',
    render: (_: unknown, d: DeviceTypeSignal) =>
      [d.aiCount, d.aoCount, d.diCount, d.doCount].reduce((sum, n) => sum + (n || 0), 0),
  },
];
export default function SignalTable({ projectId }: { projectId: number | null }) {
  const { data, isFetching, isError, refetch } = useQuery({
    queryKey: ['project', projectId, 'signal-summary'],
    queryFn: () => deviceTypeSignalService.getSignalsSummary(projectId!),
    enabled: !!projectId,
  });
  if (isError)
    return (
      <Alert
        type="error"
        message="Не удалось загрузить сводку"
        action={<Button onClick={() => refetch()}>Повторить</Button>}
      />
    );
  if (!data)
    return (
      <div className="loading">
        <Spin />
      </div>
    );
  const s = data.summary;
  const metrics = {
    Устройств: s.totalDevices,
    AI: s.totalAI,
    AO: s.totalAO,
    DI: s.totalDI,
    DO: s.totalDO,
    'Всего сигналов': s.totalSignals,
  };
  return (
    <>
      <div className="metrics">
        {Object.entries(metrics).map(([label, n]) => (
          <div key={label}>
            {label}
            <b>{n ?? '—'}</b>
          </div>
        ))}
      </div>
      <div className="bar">
        <strong>Сводная таблица сигналов по типам устройств</strong>
        <Button icon={<ReloadOutlined />} onClick={() => refetch()} loading={isFetching}>
          Обновить данные
        </Button>
      </div>
      <Table
        size="small"
        columns={columns}
        dataSource={data.deviceTypeSignals}
        rowKey="deviceType"
        pagination={false}
        scroll={{ x: 720 }}
      />
      <p className="muted" style={{ marginTop: 14 }}>
        Автоматический подсчет сигналов
      </p>
    </>
  );
}
