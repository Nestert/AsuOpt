import { useEffect, useState } from 'react';
import { Alert, App, Button, Card, Descriptions, Form, Input, Modal, Popconfirm, Select, Space, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { CopyOutlined, EditOutlined, PlusOutlined } from '@ant-design/icons';
import { Link, useBlocker, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { copyProjectSchema, createProjectSchema, updateProjectSchema, type ProjectDTO, type CreateProjectInput, type UpdateProjectInput } from '../../../../server/src/contracts/projects';
import { useProject } from '../../contexts/ProjectContext';
import { workspaceApi, workspaceError } from '../../workspace/api';
import { Loading, QueryError } from '../../workspace/QueryState';

const statuses = { active: 'Активный', archived: 'Архив', template: 'Шаблон' };
type Editor = { kind: 'create' } | { kind: 'edit' | 'copy' | 'template'; project: ProjectDTO };
type Values = { name: string; code: string; description?: string; settingsText?: string };
export function SettingsPage() { const { currentProjectId } = useProject(); return <ProjectsPage currentProjectId={currentProjectId ?? undefined} />; }
export default function ProjectsPage({ currentProjectId }: { currentProjectId?: number }) {
  const { message, modal } = App.useApp(); const client = useQueryClient(); const navigate = useNavigate();
  const [url, setUrl] = useSearchParams(); const q = url.get('q') ?? ''; const status = url.get('status');
  const requestedPage = Number(url.get('page') ?? 1); const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 && requestedPage <= 1000000 ? requestedPage : 1;
  const [search, setSearch] = useState(q); useEffect(() => setSearch(q), [q]);
  const params = { limit: 25, offset: (page - 1) * 25, ...(q ? { q } : {}), ...(status && status in statuses ? { status } : {}) };
  const change = (changes: Record<string, string | undefined>) => { const next = new URLSearchParams(url); next.delete('page'); for (const [key, value] of Object.entries(changes)) { if (value) next.set(key, value); else next.delete(key); } setUrl(next); };
  const list = useQuery({ queryKey: ['projects', 'page', params], queryFn: ({ signal }) => workspaceApi.projectList(params, signal) });
  const detail = useQuery({ queryKey: ['project', currentProjectId, 'metadata'], queryFn: ({ signal }) => workspaceApi.projectDetail(currentProjectId!, signal), enabled: currentProjectId !== undefined });
  const refresh = async () => { await Promise.all([client.invalidateQueries({ queryKey: ['projects'] }), client.invalidateQueries({ queryKey: ['project'] })]); };
  const [editor, setEditor] = useState<Editor>(); const [dirty, setDirty] = useState(false); const [error, setError] = useState<string>(); const [form] = Form.useForm<Values>();
  const save = useMutation({ mutationFn: async (body: CreateProjectInput | UpdateProjectInput) => {
    if (!editor) throw new Error('Выберите проект');
    if (editor.kind === 'create') return { project: await workspaceApi.createProject(body as CreateProjectInput) };
    if (editor.kind === 'edit') return { project: await workspaceApi.updateProject(editor.project.id, body as UpdateProjectInput) };
    return workspaceApi.copyProject(editor.project.id, copyProjectSchema.parse(body), editor.kind === 'template');
  }, onSuccess: async (result) => { const wasCopy = editor?.kind === 'copy' || editor?.kind === 'template'; setDirty(false); setEditor(undefined); setError(undefined); await refresh(); void message.success(wasCopy && 'devices' in result ? `Скопировано устройств: ${result.devices}, документов: ${result.documents}, версий: ${result.versions}` : 'Проект сохранён'); }, onError: (failure) => {
    const details = workspaceError(failure); setError(details.message); if (details.fieldErrors) form.setFields(Object.entries(details.fieldErrors).map(([name, errors]) => ({ name: (name === 'settings' ? 'settingsText' : name) as keyof Values, errors })));
  } });
  const lifecycle = useMutation({ mutationFn: ({ project, status }: { project: ProjectDTO; status: ProjectDTO['status'] }) => workspaceApi.updateProject(project.id, { expectedUpdatedAt: project.updatedAt, status }), onSuccess: async () => { await refresh(); void message.success('Статус проекта изменён'); }, onError: (failure) => { void message.error(workspaceError(failure).message); } });
  const openEditor = (next: Editor) => {
    form.resetFields(); const project = 'project' in next ? next.project : undefined;
    form.setFieldsValue({ name: next.kind === 'edit' ? project!.name : next.kind === 'copy' ? `${project!.name} · копия` : '', code: next.kind === 'edit' ? project!.code : '', description: project?.description ?? '', settingsText: project?.settings ?? '' });
    setEditor(next); setDirty(false); setError(undefined);
  };
  const close = () => { setEditor(undefined); setDirty(false); setError(undefined); };
  const cancel = () => { if (save.isPending) return; if (!dirty) close(); else modal.confirm({ title: 'Отменить изменения?', content: 'Введённые настройки проекта будут потеряны.', okText: 'Отменить изменения', cancelText: 'Продолжить редактирование', onOk: close }); };
  const blocker = useBlocker(({ currentLocation, nextLocation }) => (dirty || save.isPending) && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (blocker.state !== 'blocked' || save.isPending) return;
    const dialog = modal.confirm({ title: 'Есть несохранённые изменения', content: 'Потерять изменения проекта и перейти?', okText: 'Перейти без сохранения', cancelText: 'Остаться', onOk: () => { setDirty(false); blocker.proceed(); }, onCancel: () => blocker.reset() }); return () => dialog.destroy();
  }, [blocker, modal, save.isPending]);
  useEffect(() => { const guard = (event: BeforeUnloadEvent) => { if (dirty || save.isPending) { event.preventDefault(); event.returnValue = ''; } }; window.addEventListener('beforeunload', guard); return () => window.removeEventListener('beforeunload', guard); }, [dirty, save.isPending]);
  const submit = (values: Values) => {
    if (!editor) return;
    const body: Record<string, unknown> = { name: values.name, code: values.code, description: values.description || null };
    if (editor.kind === 'edit') body.expectedUpdatedAt = editor.project.updatedAt;
    if ((editor.kind === 'create' && values.settingsText?.trim()) || (editor.kind === 'edit' && form.isFieldTouched('settingsText'))) {
      try { body.settings = values.settingsText?.trim() ? JSON.parse(values.settingsText) : null; }
      catch { form.setFields([{ name: 'settingsText', errors: ['Введите корректный JSON объект или null'] }]); return; }
    }
    const schema = editor.kind === 'edit' ? updateProjectSchema : editor.kind === 'create' ? createProjectSchema : copyProjectSchema;
    const result = schema.safeParse(body);
    if (!result.success) { form.setFields(result.error.issues.map((issue) => ({ name: (issue.path[0] === 'settings' ? 'settingsText' : String(issue.path[0])) as keyof Values, errors: [issue.message] }))); return; }
    setError(undefined); save.mutate(result.data);
  };
  const actions = (project: ProjectDTO) => {
    const owner = !project.role || project.role === 'owner';
    return <Space wrap>
    <Button size="small" onClick={() => { void navigate(`/projects/${project.id}`); }}>Открыть</Button>
    {project.role !== 'reader' && <Button size="small" aria-label={`Копировать ${project.code}`} icon={<CopyOutlined aria-hidden />} onClick={() => openEditor({ kind: 'copy', project })}>Копировать</Button>}
    {project.role !== 'reader' && project.status === 'template' && <Button size="small" onClick={() => openEditor({ kind: 'template', project })}>Из шаблона</Button>}
    {owner && project.status !== 'archived' && <Button size="small" aria-label={`Настроить ${project.code}`} icon={<EditOutlined aria-hidden />} onClick={() => openEditor({ kind: 'edit', project })}>Настроить</Button>}
    {owner && project.code !== 'DEFAULT' && <Popconfirm key={`${project.id}:${project.status}`} title={project.status === 'archived' ? 'Восстановить проект?' : 'Архивировать проект?'} description={project.status === 'archived' ? 'Редактирование проекта снова станет доступно.' : 'Устройства и документы сохранятся и будут доступны для чтения.'} okText="Подтвердить" cancelText="Отмена" onConfirm={() => lifecycle.mutateAsync({ project, status: project.status === 'archived' ? 'active' : 'archived' }).catch(() => undefined)}><Button size="small" disabled={lifecycle.isPending}>{project.status === 'archived' ? 'Восстановить' : 'В архив'}</Button></Popconfirm>}
    {owner && project.status === 'active' && project.code !== 'DEFAULT' && <Popconfirm title="Сделать проект шаблоном?" description="Шаблон можно будет полностью копировать при создании проектов." okText="Сделать шаблоном" cancelText="Отмена" onConfirm={() => lifecycle.mutateAsync({ project, status: 'template' }).catch(() => undefined)}><Button size="small" disabled={lifecycle.isPending}>В шаблоны</Button></Popconfirm>}
    {owner && project.status === 'template' && <Button size="small" disabled={lifecycle.isPending} onClick={() => lifecycle.mutate({ project, status: 'active' })}>Снять шаблон</Button>}
    </Space>;
  };
  const columns: ColumnsType<ProjectDTO> = [
    { title: 'Проект', key: 'project', width: 270, render: (_, project) => <div><Typography.Text strong>{project.code}</Typography.Text><div>{project.name}</div></div> },
    { title: 'Статус', dataIndex: 'status', width: 100, render: (value: ProjectDTO['status']) => <Tag color={value === 'active' ? 'blue' : value === 'template' ? 'cyan' : undefined}>{statuses[value]}</Tag> },
    { title: 'Устройства', dataIndex: 'deviceCount', width: 110 }, { title: 'Документы', dataIndex: 'documentCount', width: 110 },
    { title: 'Действия', key: 'actions', width: 380, render: (_, project) => actions(project) },
  ];
  const editing = editor?.kind === 'edit'; const copying = editor?.kind === 'copy' || editor?.kind === 'template';
  const title = editing ? 'Настройки проекта' : editor?.kind === 'copy' ? 'Копировать проект' : editor?.kind === 'template' ? 'Создать из шаблона' : 'Создать проект';
  return <div className="page projects-page"><div className="projects-title"><div className="page-title"><Typography.Title level={3}>{currentProjectId ? 'Настройки и проекты' : 'Проекты'}</Typography.Title><Typography.Text type="secondary">Параметры проекта, копии и шаблоны</Typography.Text></div><Space wrap>{!currentProjectId && <Link to="/account">Аккаунт</Link>}<Button type="primary" aria-label="Создать проект" icon={<PlusOutlined aria-hidden />} onClick={() => openEditor({ kind: 'create' })}>Создать проект</Button></Space></div>
    {currentProjectId && (detail.isError ? <QueryError error={detail.error} retry={detail.refetch} /> : detail.isPending ? <Loading /> : <Card title="Текущий проект" className="project-details"><Descriptions column={{ xs: 1, sm: 2, md: 3 }} items={[{ key: 'name', label: 'Название', children: detail.data.name }, { key: 'code', label: 'Код', children: detail.data.code }, { key: 'status', label: 'Статус', children: statuses[detail.data.status] }, { key: 'description', label: 'Описание', children: detail.data.description || '—', span: 3 }]} />{detail.data.status === 'archived' && <Alert type="info" message="Архивный проект доступен для чтения. Для редактирования восстановите его." showIcon />}{actions(detail.data)}</Card>)}
    <Card title="Все проекты" className="projects-surface"><div className="projects-toolbar"><Input.Search aria-label="Поиск проектов" placeholder="Код, название, описание" value={search} allowClear onChange={(event) => { setSearch(event.target.value); if (!event.target.value) change({ q: undefined }); }} onSearch={(value) => change({ q: value.trim() || undefined })} /><Select aria-label="Статус проектов" allowClear placeholder="Все статусы" value={status ?? undefined} options={Object.entries(statuses).map(([value, label]) => ({ value, label }))} onChange={(value) => change({ status: value })} /></div>
      {list.isError ? <QueryError error={list.error} retry={list.refetch} /> : <Table<ProjectDTO> className="projects-table" rowKey="id" columns={columns} dataSource={list.data?.items ?? []} loading={list.isPending} scroll={{ x: 970 }} pagination={{ current: page, pageSize: 25, total: list.data?.total ?? 0, showSizeChanger: false, showTotal: (total) => `Всего проектов: ${total}` }} locale={{ emptyText: q || status ? 'Проекты по заданным условиям не найдены' : 'Создайте первый проект' }} onChange={(pagination) => change({ page: String(pagination.current ?? 1) })} />}
    </Card>
    <Modal title={title} open={editor !== undefined} onCancel={cancel} maskClosable={false} closable={!save.isPending} footer={<Space><Button disabled={save.isPending} onClick={cancel}>Отмена</Button><Button type="primary" aria-label={copying ? 'Создать копию' : 'Сохранить'} loading={save.isPending} onClick={() => form.submit()}>{copying ? 'Создать копию' : 'Сохранить'}</Button></Space>}>
      {error && <Alert type="error" message={error} showIcon />}
      {copying && <Alert type="info" showIcon message={`Источник: ${'project' in editor! ? editor.project.name : ''}`} description="Будут перенесены устройства, параметры, назначения, настройки и все версии документов. Файлы копии независимы. Отчёты сравнения остаются в исходном проекте." />}
      <Form form={form} layout="vertical" onValuesChange={() => { setDirty(true); setError(undefined); }} onFinish={submit} disabled={save.isPending}>
        <Form.Item name="name" label="Название проекта" rules={[{ required: true, whitespace: true, message: 'Обязательное поле' }]}><Input aria-label="Название проекта" maxLength={255} /></Form.Item>
        <Form.Item name="code" label="Код проекта" rules={[{ required: true, whitespace: true, message: 'Обязательное поле' }]} extra="Код должен быть уникальным. Буквы сохраняются в верхнем регистре."><Input aria-label="Код проекта" maxLength={50} disabled={editing && editor.project.code === 'DEFAULT'} /></Form.Item>
        <Form.Item name="description" label="Описание"><Input.TextArea aria-label="Описание проекта" maxLength={5000} autoSize={{ minRows: 2, maxRows: 5 }} /></Form.Item>
        {!copying && <Form.Item name="settingsText" label="Дополнительные настройки" rules={[{ validator: async (_rule, value: string | undefined) => {
          if ((editing && !form.isFieldTouched('settingsText')) || !value?.trim()) return;
          try { if (createProjectSchema.shape.settings.safeParse(JSON.parse(value)).success) return; } catch {}
          throw new Error('Введите корректный JSON объект или null');
        } }]} extra="JSON объект с параметрами проекта. Пустое поле или null очищает настройки; существующие ключи сохраняются при редактировании других полей."><Input.TextArea aria-label="Дополнительные настройки" spellCheck={false} autoSize={{ minRows: 3, maxRows: 10 }} /></Form.Item>}
      </Form>
    </Modal>
  </div>;
}
