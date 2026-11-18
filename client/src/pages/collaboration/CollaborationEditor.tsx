import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Form, Input, Modal, Select } from 'antd';
import { z } from 'zod';
import type { ProjectMember, ProjectRole } from '../../../../server/src/contracts/projectAccess';
import { projectMemberInviteSchema, projectMemberRoleSchema } from '../../../../server/src/contracts/projectAccess';
import { createRemarkSchema, createTaskSchema, updateTaskSchema, type ProjectTask, type ProjectRemark } from '../../../../server/src/contracts/projectCollaboration';
import { documentListSchema } from '../../../../server/src/contracts/documents';
import { workspaceApi, workspaceError } from '../../workspace/api';
import { documentsApi, newRequestKey } from '../documents/api';
import type { IoGuard } from '../ioPlacement/useIoGuard';
import { collaborationKey, teamApi } from './api';

export const roleLabels = { owner: 'Владелец', editor: 'Редактор', reader: 'Читатель' };
export const taskLabels = { open: 'Открыта', in_progress: 'В работе', done: 'Готова' };
export const remarkLabels = { open: 'Открыто', resolved: 'Устранено' };
export type Target = Pick<ProjectRemark, 'targetKind' | 'targetId'>;
export type TeamEdit = { kind: 'member'; entry?: ProjectMember } | { kind: 'task'; entry?: ProjectTask } | { kind: 'remark'; target?: Target };

function choices<T extends string>(labels: Record<T, string>) {
  return Object.entries<string>(labels).map(([value, label]) => ({ value: value as T, label }));
}
export const roleOptions = choices(roleLabels);
export const taskOptions = choices(taskLabels);
export const remarkOptions = choices(remarkLabels);
const required = (message: string) => [{ required: true, message }];

export function CollaborationEditor({ project, edit, guard, close, saved }: {
  project: number; edit: TeamEdit; guard: IoGuard; close: () => void; saved: () => void;
}) {
  const [form] = Form.useForm();
  const [problem, setProblem] = useState('');
  const [search, setSearch] = useState('');
  const kind = Form.useWatch('targetKind', form) as Target['targetKind'] | undefined;
  const requestKey = useRef<string | undefined>(undefined);
  const member = edit.kind === 'member' ? edit.entry : undefined;
  const task = edit.kind === 'task' ? edit.entry : undefined;
  const target = edit.kind === 'remark' ? edit.target : undefined;

  const assignees = useQuery({
    queryKey: [...collaborationKey(project), 'assignees'],
    enabled: edit.kind === 'task',
    queryFn: async ({ signal }) => {
      const items: ProjectMember[] = [];
      for (let offset = 0;; offset += 200) {
        const batch = await teamApi.members(project, 200, offset, signal);
        items.push(...batch.items);
        if (!batch.items.length || items.length >= batch.total) return items.filter(user => user.isActive && user.role !== 'reader');
      }
    },
  });
  const targets = useQuery({
    queryKey: [...collaborationKey(project), 'target-picker', kind, search],
    enabled: edit.kind === 'remark' && kind !== undefined && !target,
    queryFn: async ({ signal }) => kind === 'device'
      ? (await workspaceApi.list(project, { limit: 25, offset: 0, ...(search ? { q: search } : {}) }, signal)).items.map(row => ({ value: row.id, label: row.posDesignation }))
      : (await documentsApi.list(project, documentListSchema.parse({ limit: 25, offset: 0, ...(search ? { q: search } : {}) }), signal)).items.map(row => ({ value: row.id, label: row.name })),
  });
  const targetDetail = useQuery({
    queryKey: [...collaborationKey(project), 'target', target?.targetKind, target?.targetId],
    enabled: Boolean(target),
    queryFn: async ({ signal }) => target?.targetKind === 'device'
      ? (await workspaceApi.detail(project, target.targetId, signal)).device.posDesignation
      : (await documentsApi.detail(project, target!.targetId, signal)).name,
  });
  const title = edit.kind === 'member' ? member ? 'Роль участника' : 'Добавить участника'
    : edit.kind === 'task' ? task ? 'Изменить задачу' : 'Новая задача' : 'Новое замечание';
  const initial = edit.kind === 'member' ? { role: member?.role ?? 'reader' }
    : edit.kind === 'task' ? task ? { title: task.title, details: task.details, assigneeId: task.assignee.id, dueDate: task.dueDate, status: task.status } : { status: 'open' }
      : target ?? { targetKind: 'device' };
  const submit = async (values: Record<string, unknown>) => {
    if (guard.busy) return;
    setProblem('');
    guard.begin();
    try {
      if (edit.kind === 'member') {
        if (member) await teamApi.memberRole(project, member.userId, projectMemberRoleSchema.parse(values).role);
        else await teamApi.invite(project, projectMemberInviteSchema.parse(values));
      } else if (edit.kind === 'task') {
        const fields = { ...values, details: typeof values.details === 'string' && values.details.trim() ? values.details : null };
        if (task) await teamApi.updateTask(project, task.id, updateTaskSchema.parse({ ...fields, expectedUpdatedAt: task.updatedAt }));
        else await teamApi.createTask(project, createTaskSchema.parse({ ...fields, requestKey: requestKey.current ??= newRequestKey() }));
      } else {
        await teamApi.createRemark(project, createRemarkSchema.parse({ ...values, ...target, requestKey: requestKey.current ??= newRequestKey() }));
      }
      guard.complete(saved);
    } catch (error) {
      if (error instanceof z.ZodError) form.setFields(error.issues.map(issue => ({ name: issue.path.map(String), errors: [issue.message] })));
      else {
        const failure = workspaceError(error);
        form.setFields(Object.entries(failure.fieldErrors ?? {}).map(([name, errors]) => ({ name, errors })));
        setProblem(failure.message);
      }
      guard.end();
    }
  };

  return <Modal title={title} open maskClosable={false} closable={!guard.busy} keyboard={!guard.busy}
    onCancel={() => guard.leave(close)} footer={[
      <Button key="cancel" disabled={guard.busy} onClick={() => guard.leave(close)}>Отмена</Button>,
      <Button key="save" type="primary" loading={guard.busy} disabled={Boolean(target && !targetDetail.isSuccess)} onClick={() => form.submit()}>Сохранить</Button>,
    ]}>
    {problem && <Alert showIcon type="error" message={problem} />}
    <Form form={form} layout="vertical" disabled={guard.busy} initialValues={initial}
      onValuesChange={changed => {
        guard.setDirty(true); setProblem(''); requestKey.current = undefined;
        if ('targetKind' in changed) { form.setFieldValue('targetId', undefined); setSearch(''); }
      }} onFinish={values => { void submit(values); }}>
      {edit.kind === 'member' && <>
        {member ? <p>{member.username}</p> : <Form.Item name="username" label="Имя пользователя" rules={required('Укажите имя пользователя')}>
          <Input maxLength={100} autoFocus />
        </Form.Item>}
        <Form.Item name="role" label="Роль" rules={required('Выберите роль')}><Select<ProjectRole> options={roleOptions} /></Form.Item>
      </>}
      {edit.kind === 'task' && <>
        <Form.Item name="title" label="Название" rules={required('Введите название')}><Input maxLength={255} autoFocus /></Form.Item>
        <Form.Item name="details" label="Описание"><Input.TextArea maxLength={10000} autoSize={{ minRows: 2, maxRows: 5 }} /></Form.Item>
        <Form.Item name="assigneeId" label="Ответственный" rules={required('Выберите ответственного')}
          extra={assignees.isError ? <Button size="small" type="link" onClick={() => { void assignees.refetch(); }}>Повторить загрузку участников</Button> : undefined}>
          <Select showSearch optionFilterProp="label" loading={assignees.isPending}
            options={[...(assignees.data ?? []).map(user => ({ label: user.username, value: user.userId })),
              ...(task && !assignees.data?.some(user => user.userId === task.assignee.id) ? [{ label: task.assignee.username + ' (без права записи)', value: task.assignee.id, disabled: true }] : [])]} />
        </Form.Item>
        <Form.Item name="dueDate" label="Срок" rules={required('Укажите срок')}><Input type="date" /></Form.Item>
        <Form.Item name="status" label="Статус" rules={required('Выберите статус')}><Select options={taskOptions} /></Form.Item>
      </>}
      {edit.kind === 'remark' && <>
        {target ? <p>{targetDetail.isError ? 'Объект недоступен' : targetDetail.data ?? 'Загрузка объекта…'}</p> : <>
          <Form.Item name="targetKind" label="Тип объекта" rules={required('Выберите тип объекта')}>
            <Select options={[{ value: 'device', label: 'Устройство' }, { value: 'document', label: 'Документ' }]} />
          </Form.Item>
          <Form.Item name="targetId" label="Объект" rules={required('Выберите объект')}>
            <Select showSearch onSearch={setSearch} filterOption={false} loading={targets.isFetching} options={targets.data}
              placeholder="Введите обозначение или название" notFoundContent={targets.isError
                ? <Button type="link" onClick={() => { void targets.refetch(); }}>Повторить поиск</Button>
                : 'Объекты не найдены'} />
          </Form.Item>
        </>}
        <Form.Item name="text" label="Замечание" rules={required('Введите замечание')}>
          <Input.TextArea autoSize={{ minRows: 3, maxRows: 6 }} maxLength={10000} autoFocus />
        </Form.Item>
      </>}
    </Form>
  </Modal>;
}
