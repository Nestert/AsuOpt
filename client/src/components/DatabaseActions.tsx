import { useProject } from '../contexts/ProjectContext';
import React, { useState } from 'react';
import { Card, Button, Modal, Space, Spin, Alert, App } from 'antd';
import { DeleteOutlined, ClearOutlined, DatabaseOutlined } from '@ant-design/icons';
import { deviceService, signalService, databaseService } from '../services/api';

// Не используем статический confirm
// const { confirm } = Modal;

interface DatabaseActionsProps {
  onDatabaseCleared?: () => void; // Колбэк после очистки
}

const DatabaseActions: React.FC<DatabaseActionsProps> = ({ onDatabaseCleared }) => {
  const { currentProjectId } = useProject();
  const [loading, setLoading] = useState(false);
  const [isReferencesModalVisible, setIsReferencesModalVisible] = useState(false);
  const [isDevicesModalVisible, setIsDevicesModalVisible] = useState(false);
  const [isSignalsModalVisible, setIsSignalsModalVisible] = useState(false);
  const [currentTableModal, setCurrentTableModal] = useState<string>('');

  // Получаем message из App
  const { message } = App.useApp();

  // Показать модальное окно для очистки справочников
  const showClearReferencesModal = () => {
    setIsReferencesModalVisible(true);
  };

  // Показать модальное окно для очистки устройств
  const showClearDevicesModal = () => {
    setIsDevicesModalVisible(true);
  };

  // Показать модальное окно для очистки сигналов
  const showClearSignalsModal = () => {
    setIsSignalsModalVisible(true);
  };

  // Показать модальное окно для очистки конкретной таблицы
  const showClearTableModal = (tableName: string) => {
    setCurrentTableModal(tableName);
  };

  // Обработчик подтверждения очистки справочников
  const handleClearReferencesConfirm = async () => {
    setIsReferencesModalVisible(false);
    message.loading({ content: 'Выполнение операции...', key: 'clearOperation' });

    try {
      await clearReferences();
    } catch (error) {
      console.error('Ошибка очистки справочников:', error);
    }
  };

  // Обработчик подтверждения очистки устройств
  const handleClearDevicesConfirm = async () => {
    setIsDevicesModalVisible(false);
    message.loading({ content: 'Выполнение операции...', key: 'clearOperation' });

    try {
      await clearDevices();
    } catch (error) {
      console.error('Ошибка очистки устройств:', error);
    }
  };

  // Обработчик подтверждения очистки сигналов
  const handleClearSignalsConfirm = async () => {
    setIsSignalsModalVisible(false);
    message.loading({ content: 'Выполнение операции...', key: 'clearOperation' });

    try {
      await clearSignals();
    } catch (error) {
      console.error('Ошибка очистки сигналов:', error);
    }
  };

  // Обработчик очистки конкретной таблицы
  const handleClearTableConfirm = async () => {
    setCurrentTableModal('');
    message.loading({ content: 'Выполнение операции...', key: 'clearOperation' });

    try {
      await clearTable(currentTableModal);
    } catch (error) {
      console.error(`Ошибка очистки таблицы ${currentTableModal}:`, error);
    }
  };

  // Закрытие модальных окон
  const handleCancel = (type: 'references' | 'devices' | 'signals' | 'table') => {
    if (type === 'references') {
      setIsReferencesModalVisible(false);
    } else if (type === 'devices') {
      setIsDevicesModalVisible(false);
    } else if (type === 'signals') {
      setIsSignalsModalVisible(false);
    } else if (type === 'table') {
      setCurrentTableModal('');
    }
  };

  // Очистка справочников
  const clearReferences = async () => {
    setLoading(true);
    try {
      const result = await deviceService.clearAllReferences(currentProjectId!);

      message.success({
        content: `Справочники успешно очищены. Удалено: ${
          result.deletedCount !== undefined ? `${result.deletedCount} записей` : 'все записи'
        }`,
        key: 'clearOperation',
        duration: 5,
      });

      if (onDatabaseCleared) {
        onDatabaseCleared();
      }
      return result;
    } catch (error: any) {
      console.error('Ошибка при очистке справочников:', error);
      message.error({
        content: `Не удалось очистить справочники: ${error.response?.data?.message || error.message || 'Неизвестная ошибка'}`,
        key: 'clearOperation',
        duration: 5,
      });
      throw error;
    } finally {
      setLoading(false);
    }
  };

  // Очистка устройств
  const clearDevices = async () => {
    setLoading(true);
    try {
      const result = await deviceService.clearAllDevices(currentProjectId!);

      message.success({
        content: `Устройства успешно очищены. Удалено: ${
          result.deletedCount !== undefined ? `${result.deletedCount} устройств` : 'все устройства'
        }`,
        key: 'clearOperation',
        duration: 5,
      });

      if (onDatabaseCleared) {
        onDatabaseCleared();
      }
      return result;
    } catch (error: any) {
      console.error('Ошибка при очистке устройств:', error);
      message.error({
        content: `Не удалось очистить устройства: ${error.response?.data?.message || error.message || 'Неизвестная ошибка'}`,
        key: 'clearOperation',
        duration: 5,
      });
      throw error;
    } finally {
      setLoading(false);
    }
  };

  // Очистка сигналов
  const clearSignals = async () => {
    setLoading(true);
    try {
      const result = await signalService.clearAllSignals(currentProjectId!);

      message.success({
        content: `Сигналы успешно очищены. Удалено: ${
          result.deletedCount !== undefined ? `${result.deletedCount} сигналов` : 'все сигналы'
        }`,
        key: 'clearOperation',
        duration: 5,
      });

      if (onDatabaseCleared) {
        onDatabaseCleared();
      }
      return result;
    } catch (error: any) {
      console.error('Ошибка при очистке сигналов:', error);
      message.error({
        content: `Не удалось очистить сигналы: ${error.response?.data?.message || error.message || 'Неизвестная ошибка'}`,
        key: 'clearOperation',
        duration: 5,
      });
      throw error;
    } finally {
      setLoading(false);
    }
  };

  // Очистка конкретной таблицы
  const clearTable = async (tableName: string) => {
    setLoading(true);
    try {
      const result = await databaseService.clearTable(tableName, currentProjectId!);

      message.success({
        content: `Таблица ${tableName} успешно очищена. Удалено: ${
          result.deletedCount !== undefined ? `${result.deletedCount} записей` : 'все записи'
        }`,
        key: 'clearOperation',
        duration: 5,
      });

      if (onDatabaseCleared) {
        onDatabaseCleared();
      }

      return result;
    } catch (error: any) {
      console.error(`Ошибка при очистке таблицы ${tableName}:`, error);
      message.error({
        content: `Не удалось очистить таблицу ${tableName}: ${error.response?.data?.message || error.message || 'Неизвестная ошибка'}`,
        key: 'clearOperation',
        duration: 5,
      });
      throw error;
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <div className="page-heading">
        <h1>Управление базой данных</h1>
      </div>
      <div className="database">
        <Alert
          message="Очистка данных текущего проекта"
          description="Сначала удалите назначения сигналов. Таблица signal_categories общая для всех проектов. Перед удалением сохраните резервную копию."
          type="warning"
          showIcon
        />
        {loading ? (
          <Spin tip="Выполняется операция...">
            <div style={{ padding: '50px 0' }}></div>
          </Spin>
        ) : (
          <Space direction="vertical" style={{ width: '100%' }}>
            <Card type="inner" title="Очистка основных таблиц" styles={{ body: { padding: '16px' } }}>
              <div className="database-actions">
                <Button type="primary" danger icon={<DeleteOutlined />} onClick={showClearReferencesModal}>
                  Очистить справочники устройств
                </Button>

                <Button type="primary" danger icon={<ClearOutlined />} onClick={showClearDevicesModal}>
                  Очистить устройства
                </Button>

                <Button type="primary" danger icon={<DatabaseOutlined />} onClick={showClearSignalsModal}>
                  Очистить сигналы
                </Button>
              </div>
            </Card>

            <Card type="inner" title="Очистка отдельных таблиц" styles={{ body: { padding: '16px' } }}>
              <div className="database-actions">
                {Object.entries({
                  signals: 'Сигналы',
                  device_signals: 'Сигналы устройств',
                  device_type_signals: 'Сигналы по типам',
                  devices: 'Устройства',
                  device_references: 'Справочники',
                  kips: 'КИП',
                  zras: 'ЗРА',
                  signal_categories: 'Типы сигналов',
                }).map(([key, label]) => (
                  <Button key={key} danger onClick={() => showClearTableModal(key)}>
                    {label} ({key})
                  </Button>
                ))}
              </div>
            </Card>
          </Space>
        )}
      </div>

      {/* Модальное окно для очистки справочников */}
      <Modal
        title="Очистить все справочники устройств?"
        open={isReferencesModalVisible}
        onOk={handleClearReferencesConfirm}
        onCancel={() => handleCancel('references')}
        okText="Да, очистить"
        cancelText="Отмена"
        okButtonProps={{ danger: true }}
      >
        <div>
          <p>Будут удалены справочники устройств текущего проекта.</p>
          <p>Записи КИП и ЗРА также будут удалены.</p>
          <Alert message="Это действие невозможно отменить!" type="warning" />
        </div>
      </Modal>

      {/* Модальное окно для очистки устройств */}
      <Modal
        title="Очистить все устройства?"
        open={isDevicesModalVisible}
        onOk={handleClearDevicesConfirm}
        onCancel={() => handleCancel('devices')}
        okText="Да, очистить"
        cancelText="Отмена"
        okButtonProps={{ danger: true }}
      >
        <div>
          <p>Будут удалены устройства текущего проекта.</p>
          <Alert message="Это действие невозможно отменить!" type="warning" />
        </div>
      </Modal>

      {/* Модальное окно для очистки сигналов */}
      <Modal
        title="Очистить все сигналы?"
        open={isSignalsModalVisible}
        onOk={handleClearSignalsConfirm}
        onCancel={() => handleCancel('signals')}
        okText="Да, очистить"
        cancelText="Отмена"
        okButtonProps={{ danger: true }}
      >
        <div>
          <p>Будут удалены сигналы текущего проекта и их связи с устройствами.</p>
          <Alert message="Это действие невозможно отменить!" type="warning" />
        </div>
      </Modal>

      {/* Модальное окно для очистки конкретной таблицы */}
      <Modal
        title={`Очистить таблицу ${currentTableModal}?`}
        open={!!currentTableModal}
        onOk={handleClearTableConfirm}
        onCancel={() => handleCancel('table')}
        okText="Да, очистить"
        cancelText="Отмена"
        okButtonProps={{ danger: true }}
      >
        <div>
          <p>Будут удалены записи {currentTableModal} для {currentTableModal === 'signal_categories' ? 'всех проектов' : 'текущего проекта'}.</p>
          <Alert message="Это действие невозможно отменить!" type="warning" />
        </div>
      </Modal>
    </>
  );
};

export default DatabaseActions;
