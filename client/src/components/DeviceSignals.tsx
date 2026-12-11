import { useQuery, useQueryClient } from '@tanstack/react-query';
import React, { useState } from 'react';
import { Table, Button, Modal, Form, Select, InputNumber, Typography, Popconfirm, App } from 'antd';
import { signalService } from '../services/api';
import { Signal, DeviceSignal } from '../interfaces/Signal';
import { PlusOutlined, DeleteOutlined, ExclamationCircleOutlined } from '@ant-design/icons';

const { Title } = Typography;
const { Option } = Select;

interface DeviceSignalsProps {
  deviceId: number;
  projectId: number;
  readonly?: boolean;
}

const DeviceSignals: React.FC<DeviceSignalsProps> = ({ deviceId, projectId, readonly }) => {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ['project', projectId, 'assigned', deviceId],
    queryFn: () => signalService.getDeviceSignals(deviceId, projectId),
  });
  const deviceSignals = query.data || [];
  const fetchDeviceSignals = () => {
    void client.invalidateQueries({ queryKey: ['project', projectId] });
  };
  const [signals, setSignals] = useState<Signal[]>([]);
  const [isModalVisible, setIsModalVisible] = useState(false);
  const [loading, setLoading] = useState(false);
  const [form] = Form.useForm();
  const { message } = App.useApp();

  // Загрузка всех доступных сигналов при открытии модального окна
  const handleAddSignal = async () => {
    try {
      const data = await client.fetchQuery({
        queryKey: ['project', projectId, 'signals'],
        queryFn: () => signalService.getAllSignals(projectId),
      });
      setSignals(data);
      form.resetFields();
      setIsModalVisible(true);
    } catch (error) {
      message.error('Не удалось загрузить список сигналов');
    }
  };

  // Обработка отправки формы
  const handleFormSubmit = async () => {
    if (!deviceId) {
      message.error('Устройство не выбрано');
      return;
    }

    setLoading(true);
    try {
      const values = await form.validateFields();

      await signalService.assignSignalToDevice(deviceId, values.signalId, values.count, projectId);

      message.success('Сигнал успешно назначен устройству');
      setIsModalVisible(false);
      fetchDeviceSignals();
    } catch (error: any) {
      // Более детальное отображение ошибки
      const errorMessage =
        error.response?.data?.error || 'Произошла ошибка при назначении сигнала устройству';
      console.error('Ошибка при назначении сигнала:', errorMessage);
      message.error(errorMessage);
    } finally {
      setLoading(false);
    }
  };

  // Удаление назначения сигнала устройству
  const handleRemoveSignal = async (signalId: number) => {
    if (!deviceId) return;

    try {
      await signalService.removeSignalFromDevice(deviceId, signalId, projectId);
      message.success('Сигнал успешно удален с устройства');
      fetchDeviceSignals();
    } catch (error) {
      message.error('Не удалось удалить сигнал с устройства');
    }
  };

  // Колонки для таблицы сигналов устройства
  const columns = [
    {
      title: 'Название сигнала',
      dataIndex: ['signal', 'name'],
      key: 'name',
    },
    {
      title: 'Тип',
      dataIndex: ['signal', 'type'],
      key: 'type',
      filters: [
        { text: 'AI', value: 'AI' },
        { text: 'AO', value: 'AO' },
        { text: 'DI', value: 'DI' },
        { text: 'DO', value: 'DO' },
      ],
      onFilter: (value: any, record: DeviceSignal) => record.signal?.type === value,
    },
    {
      title: 'Описание',
      dataIndex: ['signal', 'description'],
      key: 'description',
    },
    {
      title: 'Количество',
      dataIndex: 'count',
      key: 'count',
      sorter: (a: DeviceSignal, b: DeviceSignal) => a.count - b.count,
    },
    {
      title: 'Действия',
      key: 'actions',
      render: (_: any, record: DeviceSignal) => (
        <Popconfirm
          title="Вы уверены, что хотите удалить этот сигнал с устройства?"
          onConfirm={() => handleRemoveSignal(record.signalId)}
          okText="Да"
          cancelText="Нет"
          icon={<ExclamationCircleOutlined style={{ color: 'red' }} />}
        >
          <Button icon={<DeleteOutlined />} size="small" danger />
        </Popconfirm>
      ),
    },
  ];

  // Фильтрация сигналов, которые еще не назначены устройству
  const getAvailableSignals = () => {
    return signals.filter((signal) => !deviceSignals.some((ds) => ds.signalId === signal.id));
  };

  return (
    <div className="device-signals">
      {deviceId ? (
        <>
          <Title level={4}>Сигналы устройства</Title>

          {/* Кнопка добавления нового сигнала */}
          <div style={{ marginBottom: 16 }}>
            <Button type="primary" icon={<PlusOutlined />} disabled={readonly} onClick={handleAddSignal}>
              Добавить сигнал
            </Button>
          </div>

          {/* Таблица сигналов устройства */}
          {query.isError ? (
            <Button onClick={() => query.refetch()}>Повторить загрузку сигналов</Button>
          ) : (
            <Table
              scroll={{ x: 550 }}
              size="small"
              columns={readonly ? columns.slice(0, -1) : columns}
              dataSource={deviceSignals}
              rowKey="id"
              loading={loading || query.isFetching}
              pagination={{ pageSize: 5 }}
            />
          )}

          {/* Модальное окно для назначения сигнала */}
          <Modal
            title="Назначить сигнал устройству"
            open={isModalVisible}
            onOk={handleFormSubmit}
            onCancel={() => setIsModalVisible(false)}
            okText="Назначить"
            cancelText="Отмена"
          >
            <Form form={form} layout="vertical" name="signalAssignForm">
              <Form.Item
                name="signalId"
                label="Сигнал"
                rules={[{ required: true, message: 'Выберите сигнал' }]}
              >
                <Select placeholder="Выберите сигнал">
                  {getAvailableSignals().map((signal) => (
                    <Option key={signal.id} value={signal.id}>
                      {signal.name} ({signal.type})
                    </Option>
                  ))}
                </Select>
              </Form.Item>

              <Form.Item
                name="count"
                label="Количество"
                rules={[{ required: true, message: 'Укажите количество' }]}
                initialValue={1}
              >
                <InputNumber min={1} style={{ width: '100%' }} />
              </Form.Item>
            </Form>
          </Modal>
        </>
      ) : (
        <div style={{ textAlign: 'center', padding: '20px' }}>
          <Title level={5}>Выберите устройство для просмотра назначенных сигналов</Title>
        </div>
      )}
    </div>
  );
};

export default DeviceSignals;
