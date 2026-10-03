import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Alert, App, Button, Card, Form, Input, Modal, Popconfirm, Select, Space, Table, Tabs, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { EditOutlined, PlusOutlined } from '@ant-design/icons';
import { useBlocker, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { signalDefinitionCreateSchema, signalDefinitionPatchSchema } from '../../../../server/src/contracts/devices';
import { useAuth } from '../../contexts/AuthContext';
import { useProject } from '../../contexts/ProjectContext';
import { projectKey, workspaceApi, workspaceError, type SignalDefinitionDTO, type SignalDefinitionPatch } from '../../workspace/api';
import { Loading, QueryError } from '../../workspace/QueryState';
const labels = { name: 'Название сигнала', type: 'Тип сигнала', category: 'Категория', connectionType: 'Тип подключения', voltage: 'Напряжение', description: 'Описание сигнала' };
const types = ['AI', 'AO', 'DI', 'DO'].map((value) => ({ value, label: value }));
export default function SignalsPage() {
  const { currentProjectId } = useProject(); const projectId = currentProjectId!;
  const { user } = useAuth(); const { message, modal } = App.useApp(); const client = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const catalog = searchParams.get('scope') === 'catalog';
  const [search, setSearch] = useState(searchParams.get('q') ?? '');
  const requestedPage = Number(searchParams.get('page') ?? 1);
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 && requestedPage <= 1000000 ? requestedPage : 1;
  const type = searchParams.get('type') ?? undefined;
  const q = searchParams.get('q') ?? undefined;
  const sort = ['name','type','totalCount'].includes(searchParams.get('sort') ?? '') ? searchParams.get('sort')! : 'type';
  const order = searchParams.get('order') === 'DESC' ? 'DESC' : 'ASC';
  const params = { limit: 50, offset: (page - 1) * 50, sort, order, ...(types.some((item) => item.value === type) ? { type } : {}), ...(q ? { q } : {}) };
  const change = (values: Record<string, string | undefined>) => {
    const next = new URLSearchParams(searchParams); next.delete('page');
    for (const [key, value] of Object.entries(values)) { if (value) next.set(key, value); else next.delete(key); }
    setSearchParams(next);
  };
  useEffect(() => { setSearch(q ?? ''); }, [q]);
  const list = useQuery({ queryKey: catalog ? ['signal-catalog', 'page', params] : [...projectKey(projectId), 'signals', params], queryFn: ({ signal }) => catalog ? workspaceApi.signalCatalog(params, signal) : workspaceApi.projectSignals(projectId, params, signal) });
  const tableRef = useRef<HTMLDivElement>(null); const [tableHeight, setTableHeight] = useState(320);
  useLayoutEffect(() => {
    const table = tableRef.current; if (!table) return;
    const measure = () => setTableHeight(Math.max(180, window.innerHeight - table.getBoundingClientRect().top - (table.querySelector('.ant-table-thead')?.getBoundingClientRect().height ?? 48) - 90));
    const observer = new ResizeObserver(measure); observer.observe(table); if (table.parentElement) observer.observe(table.parentElement);
    window.addEventListener('resize', measure); measure();
    return () => { observer.disconnect(); window.removeEventListener('resize', measure); };
  }, [list.isPending, catalog]);
  const summary = useQuery({ queryKey: [...projectKey(projectId), 'summary'], queryFn: ({ signal }) => workspaceApi.summary(projectId, signal) });
  const [editor, setEditor] = useState<SignalDefinitionDTO | 'new'>(); const [dirty, setDirty] = useState(false); const [error, setError] = useState<string>();
  const [form] = Form.useForm<SignalDefinitionPatch>();
  const refresh = async () => { await Promise.all([client.invalidateQueries({ queryKey: ['signal-catalog'] }), client.invalidateQueries({ queryKey: ['project'] })]); };
  const mutation = useMutation({ mutationFn: (body: SignalDefinitionPatch) => editor === 'new' ? workspaceApi.createSignal(body) : workspaceApi.updateSignal((editor as SignalDefinitionDTO).id, body), onSuccess: async () => { setDirty(false); setEditor(undefined); setError(undefined); await refresh(); void message.success('Определение сигнала сохранено'); }, onError: (failure) => {
    const details = workspaceError(failure); setError(details.message);
    if (details.fieldErrors) form.setFields(Object.entries(details.fieldErrors).filter(([name]) => name in labels).map(([name, errors]) => ({ name: name as keyof SignalDefinitionPatch, errors })));
  } });
  const openEditor = (item: SignalDefinitionDTO | 'new') => { form.resetFields(); form.setFieldsValue(item === 'new' ? { type: 'AI' } : Object.fromEntries(Object.keys(labels).map((key) => [key, item[key as keyof SignalDefinitionDTO]]))); setEditor(item); setDirty(false); setError(undefined); };
  const closeEditor = () => { setEditor(undefined); setDirty(false); setError(undefined); };
  const cancel = () => { if (mutation.isPending) return; if (!dirty) closeEditor(); else modal.confirm({ title: 'Отменить изменения?', content: 'Несохранённые поля определения сигнала будут потеряны.', okText: 'Отменить изменения', cancelText: 'Продолжить редактирование', onOk: closeEditor }); };
  const blocker = useBlocker(({ currentLocation, nextLocation }) => (dirty || mutation.isPending) && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (blocker.state !== 'blocked' || mutation.isPending) return;
    const dialog = modal.confirm({ title: 'Есть несохранённые изменения', content: 'Потерять изменения определения сигнала и перейти?', okText: 'Перейти без сохранения', cancelText: 'Остаться', onOk: () => { setDirty(false); blocker.proceed(); }, onCancel: () => blocker.reset() });
    return () => dialog.destroy();
  }, [blocker, modal, mutation.isPending]);
  useEffect(() => { const guard = (event: BeforeUnloadEvent) => { if (dirty || mutation.isPending) { event.preventDefault(); event.returnValue = ''; } }; window.addEventListener('beforeunload', guard); return () => window.removeEventListener('beforeunload', guard); }, [dirty, mutation.isPending]);
  const columns: ColumnsType<SignalDefinitionDTO> = [
    { title: 'Тип', dataIndex: 'type', key: 'type', width: 80, sorter: true, sortOrder: sort === 'type' ? order === 'ASC' ? 'ascend' : 'descend' : null, render: (value: string) => <Tag color="blue">{value}</Tag> },
    { title: 'Название', dataIndex: 'name', key: 'name', width: 240, sorter: true, sortOrder: sort === 'name' ? order === 'ASC' ? 'ascend' : 'descend' : null },
    { title: 'Категория', dataIndex: 'category', key: 'category', width: 200, render: (value) => value || '—' },
    { title: 'Описание', dataIndex: 'description', key: 'description', width: 240, render: (value) => value || '—' },
    { title: catalog ? 'Во всех проектах' : 'В проекте', dataIndex: 'totalCount', key: 'totalCount', width: 140, sorter: true, sortOrder: sort === 'totalCount' ? order === 'ASC' ? 'ascend' : 'descend' : null },
    ...(catalog && user?.role === 'admin' ? [{ title: 'Действия', key: 'actions', width: 155, render: (_: unknown, item: SignalDefinitionDTO) => <Space><Button size="small" aria-label={`Изменить ${item.name}`} icon={<EditOutlined />} onClick={() => openEditor(item)} /><Popconfirm title="Удалить определение сигнала?" description="Используемые сигналы защищены сервером от удаления." onConfirm={async () => { try { await workspaceApi.removeSignal(item.id); await refresh(); } catch (failure) { void message.error(workspaceError(failure).message); } }}><Button size="small" danger>Удалить</Button></Popconfirm></Space> }] : []),
  ];
  return <div className="page signals-page"><div className="page-title"><Typography.Title level={3}>Сигналы</Typography.Title><Typography.Text type="secondary">Назначения проекта и общий справочник определений</Typography.Text></div>
    {summary.isError ? <QueryError error={summary.error} retry={summary.refetch} /> : summary.isPending ? <Loading /> : <div className="overview-cards">{Object.entries(summary.data).map(([name, count]) => <Card key={name}><span className="eyebrow">{name} · в проекте</span><strong className="metric">{count}</strong></Card>)}</div>}
    <Card className="signals-surface"><Tabs activeKey={catalog ? 'catalog' : 'project'} onChange={(scope) => change({ scope: scope === 'catalog' ? scope : undefined, q: undefined, type: undefined })} items={[{ key: 'project', label: 'Назначено в проекте' }, { key: 'catalog', label: 'Общий справочник' }]} />
      <div className="signals-toolbar"><Space wrap><Input.Search aria-label="Поиск сигналов" placeholder="Название, категория, описание" allowClear value={search} onChange={(event) => { setSearch(event.target.value); if (!event.target.value) change({ q: undefined }); }} onSearch={(value) => change({ q: value.trim() || undefined })} /><Select aria-label="Фильтр типа сигнала" placeholder="Все типы" allowClear options={types} value={type} onChange={(value) => change({ type: value })} /></Space>{catalog && user?.role === 'admin' && <Button type="primary" aria-label="Создать сигнал" icon={<PlusOutlined aria-hidden />} onClick={() => openEditor('new')}>Создать сигнал</Button>}</div>
      <Typography.Paragraph type="secondary">{catalog ? 'Определения общие для всех проектов. Их изменяет администратор.' : 'Количества вычисляются из назначений устройств выбранного проекта. Назначения редактируются в карточке устройства.'}</Typography.Paragraph>
      {list.isError ? <QueryError error={list.error} retry={list.refetch} /> : <div ref={tableRef}><Table<SignalDefinitionDTO> className="signals-table" rowKey="id" dataSource={list.data?.items ?? []} loading={list.isPending} columns={columns} scroll={{ x: 900, y: tableHeight }} pagination={{ current: page, pageSize: 50, total: list.data?.total ?? 0, showSizeChanger: false, showTotal: (total) => `Всего: ${total}` }} locale={{ emptyText: q || type ? 'По заданным условиям сигналы не найдены' : catalog ? 'Справочник пока пуст' : 'В проекте ещё нет назначений сигналов' }} onChange={(pagination, _filters, sorter, extra) => { const selected = Array.isArray(sorter) ? sorter[0] : sorter; if (extra.action === 'sort') change({ sort: selected.order ? String(selected.columnKey) : undefined, order: selected.order === 'descend' ? 'DESC' : undefined }); else change({ page: String(pagination.current ?? 1) }); }} /></div>}
    </Card>
    <Modal title={editor === 'new' ? 'Создать определение сигнала' : 'Редактировать определение сигнала'} open={editor !== undefined} onCancel={cancel} maskClosable={false} closable={!mutation.isPending} footer={<Space><Button onClick={cancel} disabled={mutation.isPending}>Отмена</Button><Button type="primary" aria-label="Сохранить" loading={mutation.isPending} onClick={() => form.submit()}>Сохранить</Button></Space>}>
      {error && <Alert type="error" message={error} showIcon />}
      <Form form={form} layout="vertical" disabled={mutation.isPending} onValuesChange={() => setDirty(true)} onFinish={(values) => {
        const result = (editor === 'new' ? signalDefinitionCreateSchema : signalDefinitionPatchSchema).safeParse(values);
        if (!result.success) { form.setFields(result.error.issues.map((issue) => ({ name: String(issue.path[0]) as keyof SignalDefinitionPatch, errors: [issue.message] }))); return; }
        setError(undefined); mutation.mutate(result.data);
      }}>{Object.entries(labels).map(([name, label]) => <Form.Item key={name} name={name} label={label} rules={['name','type'].includes(name) ? [{ required: true, message: 'Обязательное поле' }] : undefined}>{name === 'type' ? <Select aria-label={label} options={types} /> : name === 'description' ? <Input.TextArea aria-label={label} maxLength={5000} autoSize={{ minRows: 2, maxRows: 5 }} /> : <Input aria-label={label} maxLength={255} allowClear />}</Form.Item>)}</Form>
    </Modal>
  </div>;
}
