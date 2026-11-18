import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Modal, Pagination, Radio, Tag } from 'antd';
import type { AccountProfileDto, AccountSessionDto, UpdateAccountPreferences } from '../../../../server/src/contracts/accounts';
import { useAuth } from '../../contexts/AuthContext';
import { Loading, NoData, QueryError } from '../../workspace/QueryState';
import type { WorkspaceError } from '../../workspace/api';
import { useIoGuard } from '../ioPlacement/useIoGuard';
import { accountApi, accountProfileKey, accountSessionKey, useAccountProfile } from './api';
import { accountDate, roleNames, useAccountRequest } from './accountState';
import { PasswordDialog } from './PasswordDialog';

const sessionLimit = 10;
const sections = { devices: 'Устройства', overview: 'Обзор', jobs: 'Центр заданий' } as const;
type SessionAction = { type: 'one'; session: AccountSessionDto } | { type: 'others' | 'all' };
const sessionName = (agent: string) => {
  if (/\bEdg\//.test(agent)) return 'Microsoft Edge';
  if (/\bFirefox\//.test(agent)) return 'Firefox';
  if (/\b(?:Headless)?Chrome\//.test(agent)) return 'Chrome';
  if (/\bSafari\//.test(agent)) return 'Safari';
  return agent || 'Браузер не указан';
};

export default function AccountPage() {
  const { user, logout } = useAuth(), navigate = useNavigate(), client = useQueryClient(), { message, modal } = App.useApp();
  const actor = user!.id;
  const profile = useAccountProfile();
  const [page, setPage] = useState(1);
  const [draft, setDraft] = useState<UpdateAccountPreferences>();
  const [prefsError, setPrefsError] = useState<WorkspaceError>();
  const [saved, setSaved] = useState(false);
  const [password, setPassword] = useState<{ dirty: boolean; error?: WorkspaceError }>();
  const [confirmation, setConfirmation] = useState<SessionAction>();
  const [sessionError, setSessionError] = useState<WorkspaceError>();
  const guard = useIoGuard('аккаунта');
  const run = useAccountRequest(guard);
  const sessionsKey = accountSessionKey(actor);
  const sessions = useQuery({ queryKey: [...sessionsKey, page],
    queryFn: ({ signal }) => accountApi.sessions(sessionLimit, (page - 1) * sessionLimit, signal) });

  const original = profile.data?.preferences;
  const preferences = draft ?? original;
  const stale = draft && original && draft.expectedUpdatedAt !== original.updatedAt;
  const change = (partial: Partial<Pick<UpdateAccountPreferences, 'startSection' | 'devicePageSize'>>) => {
    if (!original || guard.busy) return;
    const values = { startSection: original.startSection, devicePageSize: original.devicePageSize,
      expectedUpdatedAt: original.updatedAt, ...draft, ...partial };
    const modified = values.startSection !== original.startSection || values.devicePageSize !== original.devicePageSize ||
      values.expectedUpdatedAt !== original.updatedAt;
    setDraft(modified ? values : undefined);
    setSaved(false); setPrefsError(undefined);
    guard.setDirty(modified || Boolean(password?.dirty));
  };
  const reset = () => { setDraft(undefined); setPrefsError(undefined); setSaved(false); guard.setDirty(Boolean(password?.dirty)); };
  const save = () => {
    if (!draft || stale) return;
    setPrefsError(undefined);
    void run(signal => accountApi.preferences(draft, signal), result => {
      client.setQueryData<AccountProfileDto>(accountProfileKey(actor), current => current ? { ...current, preferences: result } : current);
      reset(); setSaved(true);
    }, failure => {
      setPrefsError(failure);
      if (failure.code === 'ACCOUNT_PREFERENCES_STALE') void profile.refetch();
    });
  };
  const endCurrent = () => guard.complete(() => { void Promise.resolve(navigate('/', { replace: true })).then(logout); });
  const revoke = () => {
    if (!confirmation) return;
    const { type } = confirmation;
    const endsCurrent = type === 'all' || (type === 'one' && confirmation.session.current);
    setSessionError(undefined);
    void run(async signal => {
      if (type === 'one') await accountApi.revokeOne(confirmation.session.id, signal);
      else await accountApi.revoke(type, signal);
    }, () => {
      setConfirmation(undefined);
      if (endsCurrent) { endCurrent(); return; }
      setPage(1);
      void client.invalidateQueries({ queryKey: sessionsKey });
      void message.success(type === 'others' ? 'Другие сессии завершены' : 'Сессия завершена');
    }, setSessionError);
  };
  const requestRevoke = (action: SessionAction) => { setSessionError(undefined); setConfirmation(action); };
  const closePassword = () => {
    if (guard.busy) return;
    const close = () => { setPassword(undefined); guard.setDirty(Boolean(draft)); };
    if (!password?.dirty) { close(); return; }
    modal.confirm({
      title: 'Закрыть форму смены пароля?', okText: 'Закрыть форму', cancelText: 'Продолжить', onOk: close,
    });
  };

  return <main className="account-page">
    <header className="account-page-title"><h1>Аккаунт</h1>
      <div className="account-identity"><strong>{user?.username}</strong><span>{user?.email}</span>{user && <Tag>{roleNames[user.role]}</Tag>}</div>
    </header>
    <div className="account-columns">
      <div className="account-column">
        <section className="account-panel" aria-labelledby="account-preferences-title">
          <h2 id="account-preferences-title">Личные настройки</h2>
          {profile.isError ? <QueryError error={profile.error} retry={profile.refetch} /> : !preferences ? <Loading /> : <>
            {saved && <Alert type="success" showIcon message="Настройки сохранены" />}
            {prefsError && <Alert type="error" showIcon message={prefsError.message} />}
            {stale && <Alert type="warning" showIcon message="Сохранённые настройки обновились" />}
            <fieldset className="account-choice" disabled={guard.busy || Boolean(password)}>
              <legend>Стартовый раздел проекта</legend>
              <Radio.Group value={preferences.startSection} className="account-radio"
                onChange={event => change({ startSection: event.target.value })}>
                {Object.entries(sections).map(([value, label]) => <Radio key={value} value={value}>{label}</Radio>)}
              </Radio.Group>
            </fieldset>
            <fieldset className="account-choice" disabled={guard.busy || Boolean(password)}>
              <legend>Устройств на странице</legend>
              <Radio.Group value={preferences.devicePageSize} className="account-radio"
                onChange={event => change({ devicePageSize: event.target.value })}>
                {[50, 100, 200].map(size => <Radio key={size} value={size}>{size}</Radio>)}
              </Radio.Group>
            </fieldset>
            <div className="account-actions">
              <Button type="primary" disabled={!draft || Boolean(stale) || guard.busy || Boolean(password)} onClick={save}>Сохранить настройки</Button>
              <Button disabled={!draft || guard.busy || Boolean(password)} onClick={reset}>{stale ? 'Открыть актуальные настройки' : 'Отмена'}</Button>
            </div>
          </>}
        </section>
        <section className="account-panel" aria-labelledby="account-password-title">
          <h2 id="account-password-title">Пароль</h2>
          <div className="account-actions"><Button disabled={guard.busy} onClick={() => setPassword({ dirty: false })}>Сменить пароль</Button></div>
        </section>
      </div>
      <section className="account-panel account-sessions" aria-labelledby="account-sessions-title">
        <h2 id="account-sessions-title">Активные сессии</h2>
        {sessions.isError ? <QueryError error={sessions.error} retry={sessions.refetch} /> : sessions.isPending ? <Loading />
          : sessions.data.items.length === 0 ? <NoData description="На этой странице нет активных сессий" />
          : <ul className="account-session-list" aria-label="Активные входы">
            {sessions.data.items.map(item => <li key={item.id}>
              <div className="account-session-main">
                <div className="account-session-name"><strong>{sessionName(item.userAgent)}</strong>{item.current && <Tag color="blue">Текущая сессия</Tag>}</div>
                <div className="account-hint">Вход {accountDate(item.createdAt)} · До {accountDate(item.expiresAt)}</div>
                <details><summary>Сведения о сессии</summary><div>{item.userAgent || 'Браузер не указан'}</div><code>{item.id}</code></details>
              </div>
              <Button size="small" disabled={guard.busy || Boolean(password)} onClick={() => requestRevoke({ type: 'one', session: item })}>Завершить</Button>
            </li>)}
          </ul>}
        {sessions.data && <Pagination current={page} pageSize={sessionLimit} total={sessions.data.total} showSizeChanger={false}
          hideOnSinglePage={page === 1} onChange={setPage} />}
        {sessions.data && <div className="account-actions">
          <Button disabled={guard.busy || Boolean(password) || sessions.data.total <= 1} onClick={() => requestRevoke({ type: 'others' })}>Завершить остальные</Button>
          <Button danger disabled={guard.busy || Boolean(password) || !sessions.data.total} onClick={() => requestRevoke({ type: 'all' })}>Завершить все</Button>
        </div>}
      </section>
    </div>
    {password && <PasswordDialog busy={guard.busy} error={password.error} onCancel={closePassword}
      onEdit={() => { setPassword({ dirty: true }); guard.setDirty(true); }}
      onError={error => setPassword(current => current && { ...current, error })}
      onSubmit={input => {
        setPassword(current => current && { ...current, error: undefined });
        void run(signal => accountApi.password(input, signal), endCurrent, error => setPassword(current => current && { ...current, error }));
      }} />}
    {confirmation && <Modal open className="account-dialog" title={confirmation.type === 'one' ? 'Завершить сессию?' :
      confirmation.type === 'all' ? 'Завершить все сессии?' : 'Завершить остальные сессии?'}
      okText="Завершить" cancelText="Отмена" okButtonProps={{ danger: true, loading: guard.busy }}
      cancelButtonProps={{ disabled: guard.busy }} closable={!guard.busy} keyboard={!guard.busy} maskClosable={false}
      onCancel={() => { if (!guard.busy) setConfirmation(undefined); }} onOk={revoke}>
      <p>{confirmation.type === 'one' ? `${sessionName(confirmation.session.userAgent)} · Вход ${accountDate(confirmation.session.createdAt)}.` :
        confirmation.type === 'all' ? 'Для продолжения работы потребуется войти заново.' : 'Текущий вход останется активным.'}</p>
      {(confirmation.type === 'all' || (confirmation.type === 'one' && confirmation.session.current)) && draft &&
        <Alert type="warning" showIcon message="Несохранённые настройки будут потеряны." />}
      {sessionError && <Alert type="error" showIcon message={sessionError.message} />}
    </Modal>}
  </main>;
}
