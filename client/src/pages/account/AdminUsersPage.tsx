import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Input, Modal, Pagination, Select, Tag } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { adminUsersListSchema, type AccountUserDto, userRoles } from '../../../../server/src/contracts/accounts';
import { useAuth } from '../../contexts/AuthContext';
import { Loading, NoData, QueryError } from '../../workspace/QueryState';
import type { WorkspaceError } from '../../workspace/api';
import { useIoGuard } from '../ioPlacement/useIoGuard';
import { accountApi, adminUsersKey } from './api';
import { accountDate, roleNames, useAccountRequest } from './accountState';
import { AccessDialog, CreateUserDialog } from './AdminUserDialog';

type Editor = { kind: 'create' } | { kind: 'access' | 'revoke'; user: AccountUserDto };
const limit = 15;
const statusNames = { active: 'Активные', inactive: 'Отключённые' } as const;

function AdminDirectory({ actor }: { actor: number }) {
  const [search, setSearch] = useSearchParams(), client = useQueryClient();
  const { message } = App.useApp();
  const guard = useIoGuard('учётной записи');
  const run = useAccountRequest(guard);
  const [editor, setEditor] = useState<Editor>();
  const [error, setError] = useState<WorkspaceError>();
  const q = (search.get('q') ?? '').trim().slice(0, 100);
  const role = userRoles.find(value => value === search.get('role'));
  const status = (['active', 'inactive'] as const).find(value => value === search.get('status'));
  const rawPage = Number(search.get('page'));
  const page = Number.isSafeInteger(rawPage) && rawPage >= 1 && rawPage <= 1_000_000 ? rawPage : 1;
  const input = adminUsersListSchema.parse({ q, role, status, limit, offset: (page - 1) * limit });
  const key = adminUsersKey(actor);
  const query = useQuery({ queryKey: [...key, input], queryFn: ({ signal }) => accountApi.users(input, signal) });
  const updateSearch = (name: string, value?: string) => {
    const next = new URLSearchParams(search);
    next.delete('page');
    if (value) next.set(name, value); else next.delete(name);
    setSearch(next);
  };
  const open = (next: Editor) => { setEditor(next); setError(undefined); };
  const cancel = () => guard.leave(() => { setEditor(undefined); setError(undefined); });
  const saved = (confirmation: string) => {
    guard.complete(() => setEditor(undefined));
    void client.invalidateQueries({ queryKey: key });
    void message.success(confirmation);
  };
  const onEdit = () => { guard.setDirty(true); setError(undefined); };
  const props = { error, busy: guard.busy, onCancel: cancel, onEdit, onError: setError };
  const current = editor?.kind === 'access' ? query.data?.items.find(row => row.id === editor.user.id) : undefined;

  return <main className="account-page">
    <header className="account-page-title"><h1>Пользователи</h1>
      <Button type="primary" icon={<PlusOutlined aria-hidden />} onClick={() => open({ kind: 'create' })}>Создать пользователя</Button>
    </header>
    <section className="account-panel" aria-label="Реестр пользователей">
      <div className="account-user-filters">
        <Input.Search key={q} aria-label="Поиск пользователей" placeholder="Имя пользователя или email" enterButton="Найти"
          maxLength={100} defaultValue={q} allowClear onSearch={value => updateSearch('q', value.trim())} />
        <Select aria-label="Фильтр по роли" placeholder="Все роли" allowClear value={role}
          options={userRoles.map(item => ({ value: item, label: roleNames[item] }))} onChange={value => updateSearch('role', value)} />
        <Select aria-label="Фильтр по доступу" placeholder="Любой доступ" allowClear value={status}
          options={Object.entries(statusNames).map(([value, label]) => ({ value, label }))} onChange={value => updateSearch('status', value)} />
      </div>
      {query.isError ? <QueryError error={query.error} retry={query.refetch} /> : query.isPending ? <Loading />
        : query.data.items.length === 0 ? <NoData description="Пользователи по этим условиям не найдены" /> : <>
          <div className="account-user-grid account-user-columns" aria-hidden><span>Пользователь</span><span>Роль</span><span>Доступ</span><span>Действия</span></div>
          <ul className="account-user-list" aria-label="Учётные записи">
            {query.data.items.map(subject => <li key={subject.id} className="account-user-grid">
              <div className="account-user-name"><strong>{subject.username}{actor === subject.id && <Tag>Это вы</Tag>}</strong>
                <span>{subject.email}</span><span className="account-hint">Изменено {accountDate(subject.updatedAt)}</span></div>
              <span>{roleNames[subject.role]}</span>
              <span><Tag color={subject.isActive ? 'green' : undefined}>{subject.isActive ? 'Активен' : 'Отключён'}</Tag></span>
              <div className="account-actions">
                <Button size="small" disabled={actor === subject.id || guard.busy} onClick={() => open({ kind: 'access', user: subject })}>Доступ и роль</Button>
                <Button size="small" disabled={actor === subject.id || guard.busy} onClick={() => open({ kind: 'revoke', user: subject })}>Завершить сессии</Button>
              </div>
            </li>)}
          </ul>
        </>}
      {query.data && <Pagination current={page} pageSize={limit} total={query.data.total} showSizeChanger={false} hideOnSinglePage={page === 1}
        onChange={next => updateSearch('page', next === 1 ? undefined : String(next))} />}
    </section>
    {editor?.kind === 'create' && <CreateUserDialog {...props} onSubmit={body => {
      setError(undefined);
      void run(signal => accountApi.create(body, signal), () => saved('Пользователь создан'), setError);
    }} />}
    {editor?.kind === 'access' && <AccessDialog key={editor.user.id + ':' + editor.user.updatedAt} {...props} subject={editor.user} current={current}
      onReload={subject => guard.leave(() => open({ kind: 'access', user: subject }))}
      onSubmit={body => {
        setError(undefined);
        void run(signal => accountApi.update(editor.user.id, body, signal), () => saved('Доступ сохранён'), failure => {
          setError(failure);
          if (failure.code === 'ACCOUNT_STALE') void query.refetch();
        });
      }} />}
    {editor?.kind === 'revoke' && <Modal open className="account-dialog" title="Завершить сессии пользователя?"
      okText="Завершить" cancelText="Отмена" okButtonProps={{ danger: true, loading: guard.busy }}
      cancelButtonProps={{ disabled: guard.busy }} closable={!guard.busy} keyboard={!guard.busy} maskClosable={false}
      onCancel={cancel} onOk={() => {
        setError(undefined);
        void run(signal => accountApi.revokeUser(editor.user.id, signal), result => saved(`Завершено сессий: ${result.revoked}`), setError);
      }}>
      <p className="account-subject">{editor.user.username} · {editor.user.email}</p>
      <p>Пользователь сможет войти снова, если его доступ активен.</p>
      {error && <Alert type="error" showIcon message={error.message} />}
    </Modal>}
  </main>;
}

export default function AdminUsersPage() {
  const { user } = useAuth();
  if (user?.role !== 'admin') return <main className="account-page"><Alert type="error" showIcon message="Требуются права администратора" /></main>;
  return <AdminDirectory actor={user.id} />;
}
