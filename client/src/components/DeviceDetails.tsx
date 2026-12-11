import { useState } from 'react';
import { Alert, App, Button, Dropdown, Form, Input, InputNumber, Spin, Tabs } from 'antd';
import { CloseOutlined, EditOutlined, MoreOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { deviceService, kipService, zraService } from '../services/api';
import { labels } from '../workspace/deviceFields';
import { useDraft } from '../workspace/location';
import DeviceSignals from './DeviceSignals';

type Props = {
  projectId: number;
  deviceId: number;
  readonly: boolean;
  onClose: () => void;
  onAddInSystem: () => void;
  onDeviceDeleted: () => void;
  onDeviceUpdated: () => void;
};
type Section = keyof typeof labels;
type Fields = Record<Section, Record<string, string | number>>;
export default function DeviceDetails({
  projectId,
  deviceId,
  readonly,
  onClose,
  onAddInSystem,
  onDeviceDeleted,
  onDeviceUpdated,
}: Props) {
  const { message, modal } = App.useApp();
  const [editing, edit] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('reference');
  const [form] = Form.useForm<Fields>();
  useDraft(dirty, busy);
  const query = useQuery({
    queryKey: ['project', projectId, 'device', deviceId],
    queryFn: async () => {
      const row = await deviceService.getDeviceById(deviceId);
      if (row.reference.id !== deviceId || row.reference.projectId !== projectId)
        throw new Error('Устройство не найдено в проекте');
      return row;
    },
  });
  const data = query.data;
  if (!data)
    return (
      <aside className="inspector">
        <Button onClick={onClose}>Закрыть</Button>
        {query.isError ? (
          <Alert
            type="error"
            message="Не удалось открыть устройство"
            action={<Button onClick={() => query.refetch()}>Повторить</Button>}
          />
        ) : (
          <Spin />
        )}
      </aside>
    );
  const d = data.reference;
  const save = async (values: Fields) => {
    if (readonly || busy) return;
    setBusy(true);
    setError('');
    const tasks: Promise<unknown>[] = [];
    function changes(section: Section) {
      return Object.fromEntries(
        Object.entries(values[section] || {}).filter(([key]) => form.isFieldTouched([section, key])),
      );
    }
    const common = changes('reference'),
      kip = changes('kip'),
      zra = changes('zra');
    if (Object.keys(common).length) tasks.push(deviceService.updateDeviceById(d.id, common));
    if (data.kip && Object.keys(kip).length) tasks.push(kipService.updateKip(data.kip.id, kip));
    if (data.zra && Object.keys(zra).length) tasks.push(zraService.updateZra(data.zra.id, zra));
    const results = await Promise.allSettled(tasks);
    const failed = results.filter((r) => r.status === 'rejected').length;
    if (failed)
      setError(
        failed < results.length
          ? 'Часть данных сохранена. Проверьте поля и повторите сохранение.'
          : 'Не удалось сохранить данные. Проверьте поля и повторите попытку.',
      );
    else {
      edit(false);
      setDirty(false);
      message.success('Устройство сохранено');
    }
    onDeviceUpdated();
    setBusy(false);
  };
  function fields(section: Section) {
    const record = data?.[section];
    const values = Object.entries(labels[section]);
    if (!editing)
      return (
        <dl className="properties">
          {values.map(([key, title]) => (
            <div key={key}>
              <dt>{title}</dt>
              <dd>{String(record?.[key as keyof typeof record] ?? '') || '—'}</dd>
            </div>
          ))}
        </dl>
      );
    return (
      <div className="editor">
        {values.map(([key, title]) => {
          const required = key === 'posDesignation' || key === 'deviceType';
          return (
            <Form.Item
              key={key}
              name={[section, key]}
              label={title}
              rules={required ? [{ required: true, whitespace: true, message: 'Заполните поле' }] : []}
            >
              {key === 'controlPoints' || key === 'fittingsCount' ? (
                <InputNumber min={0} precision={0} />
              ) : key === 'description' || key === 'note' ? (
                <Input.TextArea autoSize />
              ) : (
                <Input />
              )}
            </Form.Item>
          );
        })}
      </div>
    );
  }
  return (
    <aside className="inspector" aria-label="Карточка устройства">
      <div className="inspector-title">
        <div>
          <h2>{d.posDesignation}</h2>
          <span>{d.deviceType}</span>
        </div>
        {!readonly && !editing && (
          <>
            <Button
              icon={<EditOutlined />}
              aria-label="Редактировать"
              title="Редактировать"
              onClick={() => {
                form.resetFields();
                edit(true);
                if (tab === 'signals') setTab('reference');
              }}
            />
            <Dropdown
              trigger={['click']}
              menu={{
                items: [
                  { key: 'child', label: 'Добавить в эту систему', onClick: onAddInSystem },
                  {
                    key: 'delete',
                    label: 'Удалить устройство',
                    danger: true,
                    onClick: () =>
                      modal.confirm({
                        title: 'Удалить ' + d.posDesignation + '?',
                        content: 'Удаление устройства невозможно отменить.',
                        okType: 'danger',
                        okText: 'Удалить',
                        onOk: async () => {
                          setBusy(true);
                          try {
                            await deviceService.deleteDeviceById(deviceId, projectId);
                            onDeviceDeleted();
                            message.success('Устройство удалено');
                          } catch {
                            message.error('Удалить устройство не удалось');
                          } finally {
                            setBusy(false);
                          }
                        },
                      }),
                  },
                ],
              }}
            >
              <Button type="text" aria-label="Действия устройства" icon={<MoreOutlined />} />
            </Dropdown>
          </>
        )}
        <Button
          type="text"
          aria-label="Закрыть карточку"
          disabled={busy}
          onClick={onClose}
          icon={<CloseOutlined />}
        />
      </div>
      {error && <Alert type="error" message={error} />}
      <Form
        form={form}
        layout="vertical"
        component={false}
        initialValues={data}
        disabled={busy || readonly}
        onValuesChange={() => setDirty(true)}
        onFinish={save}
        onFinishFailed={() => setTab('reference')}
      >
        <div className="details-scroll">
          <Tabs
            activeKey={tab}
            onChange={setTab}
            items={[
              { key: 'reference', label: 'Общее', forceRender: true, children: fields('reference') },
              ...(data.dataType === 'kip'
                ? [{ key: 'kip', label: 'КИП', forceRender: true, children: fields('kip') }]
                : []),
              ...(data.dataType === 'zra'
                ? [{ key: 'zra', label: 'ЗРА', forceRender: true, children: fields('zra') }]
                : []),
              {
                key: 'signals',
                label: 'Сигналы',
                disabled: editing,
                children: <DeviceSignals projectId={projectId} deviceId={deviceId} readonly={readonly} />,
              },
            ]}
          />
        </div>
        {editing && (
          <div className="edit-actions">
            <Button type="primary" disabled={!dirty || readonly} loading={busy} onClick={() => form.submit()}>
              Сохранить
            </Button>
            <Button
              disabled={busy}
              onClick={() => {
                form.resetFields();
                edit(false);
                setDirty(false);
                setError('');
              }}
            >
              Отмена
            </Button>
          </div>
        )}
      </Form>
    </aside>
  );
}
