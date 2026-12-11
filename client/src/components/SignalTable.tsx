import { Table, Button, Alert, Spin } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { ReloadOutlined } from '@ant-design/icons';
import { apiClient, deviceTypeSignalService } from '../services/api';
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
type Diagnostic = { id: number; deviceId: number; signalId: number; reason: string };
const reasons: Record<string, string> = {
  ambiguous_device: 'Повтор обозначения устройства',
  duplicate_assignment: 'Повтор назначения',
  missing_reference: 'Нет позиции в реестре',
  missing_signal: 'Нет сигнала',
  missing_device: 'Нет устройства',
  ambiguous_reference: 'Повтор позиции в реестре',
  project_mismatch: 'Проекты не совпадают',
};

export default function SignalTable({ projectId, admin }: { projectId: number | null; admin?: boolean }) {
  const check = useQuery({
    queryKey: ['project', projectId, 'signal-diagnostics'],
    queryFn: async () =>
      (await apiClient.get<Diagnostic[]>('/signals/diagnostics', { params: { projectId } })).data,
    enabled: false,
    retry: false,
    gcTime: 0,
  });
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
        {admin && (
          <Button loading={check.isFetching} onClick={() => check.refetch()}>
            Проверить назначения
          </Button>
        )}
        <Button
          icon={<ReloadOutlined />}
          onClick={() => {
            void refetch();
            if (admin && check.isFetched) void check.refetch();
          }}
          loading={isFetching}
        >
          Обновить данные
        </Button>
      </div>
      {admin && check.isError && <Alert type="error" message="Не удалось проверить назначения" />}
      {admin &&
        !check.isError &&
        check.data &&
        (check.data.length ? (
          <>
            <Alert type="warning" message={'Исключено из сводки · ' + check.data.length} />
            <Table<Diagnostic>
              size="small"
              rowKey="id"
              dataSource={check.data}
              columns={[
                { title: 'ID назначения', dataIndex: 'id' },
                { title: 'ID устройства', dataIndex: 'deviceId' },
                { title: 'ID сигнала', dataIndex: 'signalId' },
                { title: 'Причина', dataIndex: 'reason', render: (key: string) => reasons[key] || key },
              ]}
            />
          </>
        ) : (
          <Alert type="success" message="Неразрешённых назначений нет" />
        ))}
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
