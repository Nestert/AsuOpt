import { useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Pagination, Popconfirm, Select, Tabs, Tag, Typography } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { remarkListSchema, taskListSchema } from '../../../../server/src/contracts/projectCollaboration';
import { useProject } from '../../contexts/ProjectContext';
import { Loading, NoData, QueryError } from '../../workspace/QueryState';
import { workspaceError } from '../../workspace/api';
import { useIoGuard } from '../ioPlacement/useIoGuard';
import { collaborationKey, teamApi } from './api';
import { CollaborationEditor, remarkLabels, remarkOptions, roleLabels, taskLabels, taskOptions, type TeamEdit } from './CollaborationEditor';
import './collaboration.css';

const size = 25;
const dateDisplay = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeZone: 'UTC' });
const showDate = (date: string) => dateDisplay.format(new Date(date));
const viewNames = { tasks: 'Задачи', remarks: 'Замечания', members: 'Состав' };
const namedNumber = (value: string | null) => {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : undefined;
};
const defaultTaskQuery = taskListSchema.parse({});
const defaultRemarkQuery = remarkListSchema.parse({});

function Entry({ title, details, status, actions }: { title: ReactNode; details: ReactNode; status?: ReactNode; actions?: ReactNode }) {
  return <li className="team-entry">
    <div className="team-entry-main"><div className="team-entry-title">{title}</div>{details}</div>
    {status && <div className="team-entry-status">{status}</div>}
    {actions && <div className="team-entry-actions">{actions}</div>}
  </li>;
}

export default function CollaborationPage() {
  const { currentProjectId, currentProject, refreshProjects } = useProject();
  const project = currentProjectId!, role = currentProject?.role;
  const archived = currentProject?.status === 'archived';
  const mayEdit = !archived && (role === 'owner' || role === 'editor');
  const mayManage = !archived && role === 'owner';
  const [params, setParams] = useSearchParams();
  const viewParam = params.get('view');
  const view = viewParam === 'remarks' || viewParam === 'members' ? viewParam : 'tasks';
  const page = namedNumber(params.get('page')) ?? 1, offset = Math.min(Number.MAX_SAFE_INTEGER, (page - 1) * size);
  const taskInput = taskListSchema.safeParse({ limit: size, offset, status: params.get('status') ?? undefined });
  const remarkInput = remarkListSchema.safeParse({ limit: size, offset, status: params.get('status') ?? undefined,
    targetKind: params.get('targetKind') ?? undefined, targetId: params.get('targetId') ?? undefined });
  const target = remarkInput.success && remarkInput.data.targetKind && remarkInput.data.targetId
    ? { targetKind: remarkInput.data.targetKind, targetId: remarkInput.data.targetId } : undefined;
  const base = collaborationKey(project), client = useQueryClient();
  const members = useQuery({ queryKey: [...base, 'members', offset], enabled: view === 'members',
    queryFn: ({ signal }) => teamApi.members(project, size, offset, signal) });
  const tasks = useQuery({ queryKey: [...base, 'tasks', taskInput.data, offset], enabled: view === 'tasks',
    queryFn: ({ signal }) => teamApi.tasks(project, taskInput.data ?? { ...defaultTaskQuery, offset }, signal) });
  const remarks = useQuery({ queryKey: [...base, 'remarks', remarkInput.data, offset], enabled: view === 'remarks',
    queryFn: ({ signal }) => teamApi.remarks(project, remarkInput.data ?? { ...defaultRemarkQuery, offset }, signal) });
  const [edit, setEdit] = useState<TeamEdit>();
  const [error, setError] = useState('');
  const guard = useIoGuard('команды проекта');
  const go = (patch: Record<string, string | undefined>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(patch)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setParams(next);
  };
  const open = (next: TeamEdit) => { setError(''); setEdit(next); };
  const reload = () => { void client.invalidateQueries({ queryKey: base }); };
  const saved = () => {
    if (edit?.kind === 'member') void refreshProjects();
    setEdit(undefined); reload();
  };
  const change = async (request: () => Promise<unknown>, membership = false) => {
    if (guard.busy) return;
    guard.begin(); setError('');
    try {
      await request(); reload();
      if (membership) {
        void refreshProjects();
        if (members.data?.items.length === 1 && page > 1) guard.complete(() => go({ page: String(page - 1) }));
      }
    } catch (failure) { setError(workspaceError(failure).message); reload(); }
    finally { guard.end(); }
  };
  const rowPath = (kind: 'device' | 'document', id: number) => `/projects/${project}/${kind}s/${id}`;
  const header = view === 'members' ? mayManage && <Button type="primary" icon={<PlusOutlined />} onClick={() => open({ kind: 'member' })}>Добавить участника</Button>
    : view === 'tasks' ? mayEdit && <Button type="primary" icon={<PlusOutlined />} onClick={() => open({ kind: 'task' })}>Новая задача</Button>
      : mayEdit && <Button type="primary" icon={<PlusOutlined />} onClick={() => open({ kind: 'remark', target })}>Новое замечание</Button>;
  const query = view === 'tasks' ? tasks : view === 'remarks' ? remarks : members;
  const panel = <section className="team-panel" aria-label={viewNames[view]}>
      <div className="team-toolbar">
        <div className="team-filters">
          {view === 'tasks' && <Select aria-label="Статус задач" value={taskInput.data?.status ?? 'all'}
            options={[{ value: 'all', label: 'Все статусы' }, ...taskOptions]} onChange={status => go({ status: status === 'all' ? undefined : status, page: undefined })} />}
          {view === 'remarks' && <Select aria-label="Статус замечаний" value={remarkInput.data?.status ?? 'all'}
            options={[{ value: 'all', label: 'Все статусы' }, ...remarkOptions]} onChange={status => go({ status: status === 'all' ? undefined : status, page: undefined })} />}
          {view === 'remarks' && target && <Button onClick={() => go({ targetKind: undefined, targetId: undefined, page: undefined })}>
            Все замечания
          </Button>}
          {view === 'members' && <Typography.Text type="secondary">{members.data ? `Участников: ${members.data.total}` : 'Участники'}</Typography.Text>}
        </div>
        {header}
      </div>
      {error && <Alert showIcon type="error" message={error} />}
      {query.isError ? <QueryError error={query.error} retry={query.refetch} /> : query.isPending ? <Loading /> :
        !query.data.items.length ? <NoData description={view === 'members' ? 'Участников нет' : view === 'tasks' ? 'Задач по этим условиям нет' : 'Замечаний по этим условиям нет'} /> :
          <ul className="team-list">
            {view === 'tasks' && tasks.data?.items.map(task => <Entry key={task.id} title={task.title}
              details={<>{task.details && <p>{task.details}</p>}<p className="team-meta">
                <span>{task.assignee.username}</span><time dateTime={task.dueDate}>Срок {showDate(task.dueDate)}</time>
                {!task.assignee.canEdit && <Tag color="orange">Нужен ответственный</Tag>}</p></>}
              status={<Tag color={task.status === 'done' ? 'green' : task.status === 'in_progress' ? 'blue' : undefined}>{taskLabels[task.status]}</Tag>}
              actions={mayEdit && <Button size="small" aria-label={`Изменить задачу ${task.title}`} onClick={() => open({ kind: 'task', entry: task })}>Изменить</Button>} />)}
            {view === 'remarks' && remarks.data?.items.map(remark => <Entry key={remark.id}
              title={remark.targetAvailable ? <Link to={rowPath(remark.targetKind, remark.targetId)}>{remark.targetLabel}</Link> : remark.targetLabel}
              details={<><p>{remark.text}</p><p className="team-meta"><span>{remark.createdBy.username}</span>
                <time dateTime={remark.createdAt}>{showDate(remark.createdAt)}</time>{!remark.targetAvailable && <Tag>Объект удалён</Tag>}</p></>}
              status={<Tag color={remark.status === 'resolved' ? 'green' : undefined}>{remarkLabels[remark.status]}</Tag>}
              actions={mayEdit && <Button size="small" disabled={guard.busy} onClick={() => { void change(() => teamApi.updateRemark(project, remark.id, {
                status: remark.status === 'open' ? 'resolved' : 'open', expectedUpdatedAt: remark.updatedAt,
              })); }}>{remark.status === 'open' ? 'Устранено' : 'Открыть снова'}</Button>} />)}
            {view === 'members' && members.data?.items.map(member => <Entry key={member.userId} title={member.username}
              details={!member.isActive && <p className="team-meta">Учётная запись отключена</p>}
              status={<Tag color={member.role === 'owner' ? 'blue' : undefined}>{roleLabels[member.role]}</Tag>}
              actions={mayManage && <>
                <Button size="small" disabled={guard.busy} aria-label={`Сменить роль ${member.username}`} onClick={() => open({ kind: 'member', entry: member })}>Сменить роль</Button>
                <Popconfirm title={`Убрать участника ${member.username}?`} description="Доступ к проекту завершится."
                  okText="Убрать" cancelText="Отмена" onConfirm={() => change(() => teamApi.removeMember(project, member.userId), true)}>
                  <Button size="small" danger disabled={guard.busy}>Убрать</Button>
                </Popconfirm></>} />)}
          </ul>}
      {query.data && query.data.total > size && <Pagination current={page} pageSize={size} total={query.data.total}
        showSizeChanger={false} onChange={next => go({ page: next > 1 ? String(next) : undefined })} />}
    </section>;
  return <main className="page team-page">
    <header className="team-heading"><Typography.Title level={3}>Команда проекта</Typography.Title>
      {role && <Tag color={role === 'owner' ? 'blue' : undefined}>{roleLabels[role]}</Tag>}</header>
    {archived && <Alert showIcon type="info" message="Архивный проект открыт для чтения." />}
    <Tabs activeKey={view} onChange={next => { setError(''); setParams(next === 'tasks' ? {} : { view: next }); }}
      items={Object.entries(viewNames).map(([key, label]) => ({ key, label, children: key === view ? panel : null }))} />
    {edit && <CollaborationEditor project={project} edit={edit} guard={guard} close={() => setEdit(undefined)} saved={saved} />}
  </main>;
}
