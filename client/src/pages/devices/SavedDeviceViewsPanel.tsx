import { useRef, useState } from 'react';
import { Alert, Button, Drawer, Empty, Form, Input, List, Pagination, Popconfirm, Radio, Space, Spin, Tabs } from 'antd';
import { DeleteOutlined, EditOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AccountPreferences } from '../../../../server/src/contracts/accounts';
import {
  createSavedDeviceViewSchema, renameSavedDeviceViewSchema,
  type CreateSavedDeviceView, type RenameSavedDeviceView, type SavedDeviceView, type SavedDeviceViewScope,
} from '../../../../server/src/contracts/savedDeviceViews';
import { projectKey, workspaceError } from '../../workspace/api';
import { QueryError } from '../../workspace/QueryState';
import { deviceViewConfiguration, deviceViewParams, readViews, type SavedView } from './state';
import { savedDeviceViewsApi as api } from './savedDeviceViewsApi';
import './savedDeviceViews.css';

type ConfigurationInput = ReturnType<typeof deviceViewConfiguration>;
type Draft =
  | { mode: 'create'; name: string; scope: SavedDeviceViewScope; configuration: ConfigurationInput; fromBrowser?: boolean }
  | { mode: 'rename'; name: string; view: SavedDeviceView };
type Write =
  | { mode: 'create'; data: CreateSavedDeviceView }
  | { mode: 'rename'; id: string; data: RenameSavedDeviceView }
  | { mode: 'remove'; view: SavedDeviceView };
type Tab = SavedDeviceViewScope | 'browser';
type Props = {
  project: number; userId: number; storageKey: string; archived: boolean; canShare: boolean;
  current: ConfigurationInput; defaultSize?: AccountPreferences['devicePageSize'];
  onApply: (params: URLSearchParams, columns: string[]) => void; onClose: () => void;
};
const pageSize = 15;

export function SavedDeviceViewsPanel({ project, userId, storageKey, archived, canShare, current, defaultSize, onApply, onClose }: Props) {
  const [local] = useState(() => readViews(storageKey));
  const [tab, setTab] = useState<Tab>('personal');
  const [page, setPage] = useState(1);
  const [draft, setDraft] = useState<Draft>();
  const [error, setError] = useState<string>();
  const [nameError, setNameError] = useState<string>();
  const lastRequest = useRef<{ identity: string; key: string } | undefined>(undefined);
  const client = useQueryClient();
  const key = [...projectKey(project), 'device-views', userId];
  const scope = tab === 'browser' ? 'personal' : tab;
  const params = { scope, limit: pageSize, offset: (page - 1) * pageSize };
  const views = useQuery({ queryKey: [...key, params], queryFn: ({ signal }) => api.list(project, params, signal), enabled: tab !== 'browser' });
  const changeTab = (next: Tab) => { setTab(next); setPage(1); setDraft(undefined); setError(undefined); setNameError(undefined); };

  const mutation = useMutation({
    mutationFn: async (write: Write) => {
      if (write.mode === 'create') return api.create(project, write.data);
      if (write.mode === 'rename') return api.rename(project, write.id, write.data);
      return api.remove(project, write.view.id, write.view.version);
    },
    onSuccess: async (_, write) => {
      if (write.mode === 'create') {
        lastRequest.current = undefined;
        changeTab(write.data.scope);
      }
      if (write.mode === 'remove' && views.data?.items.length === 1 && page > 1) setPage(page - 1);
      setDraft(undefined);
      await client.invalidateQueries({ queryKey: key });
    },
    onError: failure => {
      const details = workspaceError(failure);
      if (details.fieldErrors?.name?.length) setNameError(details.fieldErrors.name[0]);
      else setError(details.message);
      if (details.code === 'DEVICE_VIEW_CHANGED' || details.code === 'DEVICE_VIEW_NOT_FOUND') {
        void client.invalidateQueries({ queryKey: key });
      }
    },
  });

  const start = (next: Draft) => { setDraft(next); setError(undefined); setNameError(undefined); };
  const remove = (view: SavedDeviceView) => {
    setError(undefined);
    mutation.mutate({ mode: 'remove', view });
  };
  const save = () => {
    if (!draft || mutation.isPending) return;
    setError(undefined);
    setNameError(undefined);
    const name = draft.name.trim();
    if (draft.mode === 'rename') {
      const input = renameSavedDeviceViewSchema.safeParse({ name, expectedVersion: draft.view.version });
      if (!input.success) { setNameError(input.error.issues[0].message); return; }
      mutation.mutate({ mode: 'rename', id: draft.view.id, data: input.data });
      return;
    }
    if (!draft.configuration.success) return;
    const input = { name, scope: draft.scope, configuration: draft.configuration.data };
    const identity = JSON.stringify(input);
    if (lastRequest.current?.identity !== identity) lastRequest.current = { identity, key: crypto.randomUUID() };
    const parsed = createSavedDeviceViewSchema.safeParse({ ...input, requestKey: lastRequest.current.key });
    if (!parsed.success) { setNameError(parsed.error.issues[0].message); return; }
    mutation.mutate({ mode: 'create', data: parsed.data });
  };

  const remoteRow = (view: SavedDeviceView) => <List.Item key={view.id} className="device-view-row">
    <Button type="link" className="device-view-name" disabled={mutation.isPending} onClick={() => onApply(deviceViewParams(view.configuration), view.configuration.columns)}>{view.name}</Button>
    {view.canManage && <Space size={4} className="device-view-actions">
      <Button type="text" icon={<EditOutlined />} aria-label={`Переименовать ${view.name}`} title="Переименовать"
        disabled={mutation.isPending} onClick={() => start({ mode: 'rename', name: view.name, view })} />
      <Popconfirm title="Удалить представление?" okText="Удалить" cancelText="Отмена" onConfirm={() => remove(view)} disabled={mutation.isPending}>
        <Button type="text" icon={<DeleteOutlined />} aria-label={`Удалить ${view.name}`} title="Удалить" disabled={mutation.isPending} />
      </Popconfirm>
    </Space>}
  </List.Item>;

  const localRow = (view: SavedView, index: number) => {
    const search = new URLSearchParams(view.search);
    const columns = [...new Set(['posDesignation', ...view.columns])];
    const configuration = deviceViewConfiguration(search, columns, defaultSize);
    return <List.Item key={index} className="device-view-row">
      <Button type="link" className="device-view-name" onClick={() => onApply(search, columns)}>{view.name}</Button>
      {!archived && <Button size="small" disabled={!configuration.success || mutation.isPending}
        title={configuration.success ? undefined : 'Измените устаревшие параметры перед сохранением'}
        onClick={() => start({ mode: 'create', name: view.name, scope: 'personal', fromBrowser: true, configuration })}>Перенести</Button>}
    </List.Item>;
  };

  return <Drawer open aria-labelledby="device-views-title" title={<span id="device-views-title">Представления устройств</span>} width={460}
    styles={{ wrapper: { maxWidth: '100vw' } }}
    maskClosable={!mutation.isPending} keyboard={!mutation.isPending}
    onClose={() => { if (!mutation.isPending) onClose(); }}>
    <div className="device-views-content">
      {!archived && !draft && <div>
        <Button type="primary" disabled={!current.success || mutation.isPending}
          onClick={() => start({ mode: 'create', scope: 'personal', name: '', configuration: current })}>Сохранить текущий вид</Button>
      </div>}
      {draft && <Form layout="vertical" className="device-view-form" onFinish={save}>
        <Form.Item label="Название представления" htmlFor="device-view-name" className="device-view-field" validateStatus={nameError ? 'error' : undefined} help={nameError}>
          <Input autoFocus id="device-view-name" value={draft.name} onChange={event => { setDraft({ ...draft, name: event.target.value }); setNameError(undefined); }}
            maxLength={100} disabled={mutation.isPending} />
        </Form.Item>
        {draft.mode === 'create' && canShare && <Form.Item label="Доступ" className="device-view-field">
          <Radio.Group value={draft.scope} onChange={event => setDraft({ ...draft, scope: event.target.value })}
            disabled={mutation.isPending} options={[{ label: 'Личное', value: 'personal' }, { label: 'Для команды проекта', value: 'shared' }]} />
        </Form.Item>}
        <Space>
          <Button type="primary" htmlType="submit" loading={mutation.isPending} disabled={!draft.name.trim()}>
            {draft.mode === 'create' && draft.fromBrowser ? 'Перенести представление' : 'Сохранить представление'}
          </Button>
          <Button disabled={mutation.isPending} onClick={() => { setDraft(undefined); setError(undefined); setNameError(undefined); }}>Отмена</Button>
        </Space>
      </Form>}
      {error && <Alert type="error" showIcon message={error} />}
      {!current.success && !archived && <Alert type="warning" showIcon message="Исправьте фильтры или колонки, чтобы сохранить текущий вид." />}
      <Tabs activeKey={tab} onChange={value => changeTab(value as Tab)} items={[
        { key: 'personal', label: 'Личные', disabled: mutation.isPending },
        { key: 'shared', label: 'Общие', disabled: mutation.isPending },
        ...(local.length ? [{ key: 'browser', label: 'В браузере', disabled: mutation.isPending }] : []),
      ]} />
      {tab === 'browser' ? <List dataSource={local} renderItem={localRow} />
        : views.isError ? <QueryError error={views.error} retry={views.refetch} />
        : views.isPending ? <Spin aria-label="Загрузка представлений" />
        : <>
          {views.data.items.length
            ? <List dataSource={views.data.items} renderItem={remoteRow} />
            : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={tab === 'shared' ? 'Общих представлений пока нет' : 'Личных представлений пока нет'} />}
          {views.data.total > pageSize && <Pagination size="small" current={page} pageSize={pageSize} total={views.data.total}
            showSizeChanger={false} disabled={mutation.isPending} onChange={setPage} />}
        </>}
    </div>
  </Drawer>;
}
