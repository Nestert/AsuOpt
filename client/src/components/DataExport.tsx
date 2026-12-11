import React, { useState } from 'react';
import { Card, Button, Typography, Spin, Alert, App, Tabs } from 'antd';
import { FileExcelOutlined } from '@ant-design/icons';
import SignalExport from './SignalExport';
import { useUrl } from '../workspace/location';
import { exportService } from '../services/api';

const { Title } = Typography;

// Компонент-обертка для использования App.useApp()
const DataExport: React.FC = () => {
  return (
    <App>
      <DataExportContent />
    </App>
  );
};

// Основной контент компонента
const DataExportContent: React.FC = () => {
  const [loading, setLoading] = useState(false);
  const { message: msg } = App.useApp();
  const { params, change } = useUrl();

  // Обработчик экспорта устройств в Excel
  const handleExportDevices = async () => {
    try {
      setLoading(true);

      const blob = await exportService.exportDevicesToExcel();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `devices_export_${new Date().toISOString().slice(0, 10)}.xlsx`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);

      msg.success('Устройства успешно экспортированы в Excel');
    } catch (error) {
      console.error('Ошибка при экспорте устройств:', error);
      msg.error('Не удалось экспортировать устройства');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="data-export">
      <h1>Экспорт данных</h1>
      <Alert
        style={{ marginBlock: 16 }}
        message={params.get('report') === 'devices' ? 'Устройства всех проектов' : 'Сигналы текущего проекта'}
        description="Поиск, фильтры и отмеченные строки не ограничивают состав отчёта."
        type="info"
        showIcon
      />
      <Tabs
        activeKey={params.get('report') === 'devices' ? 'devices' : 'signals'}
        onChange={(report) => change({ report })}
        items={[
          {
            key: 'signals',
            label: 'Экспорт сигналов',
            children: <SignalExport />,
          },
          {
            key: 'devices',
            label: 'Экспорт устройств',
            children: (
              <Card variant="borderless">
                <Title level={4}>Экспорт устройств</Title>
                <Button
                  type="primary"
                  onClick={handleExportDevices}
                  loading={loading}
                  icon={<FileExcelOutlined />}
                  size="large"
                >
                  Экспортировать устройства в Excel
                </Button>

                {loading && (
                  <div style={{ marginTop: 16, textAlign: 'center' }}>
                    <Spin />
                    <div style={{ marginTop: 8 }}>Подготовка файла для экспорта...</div>
                  </div>
                )}
              </Card>
            ),
          },
        ]}
      />
    </div>
  );
};

export default DataExport;
