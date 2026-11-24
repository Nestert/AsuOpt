import { Alert, Button, Tag } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { Navigate } from 'react-router-dom';
import type { OperationsBackup, OperationsStatus } from '../../../../server/src/contracts/operations';
import { type JobState } from '../../../../server/src/contracts/jobs';
import { useAuth } from '../../contexts/AuthContext';
import { apiClient } from '../../services/api';
import { Loading, QueryError } from '../../workspace/QueryState';
import { accountDate } from '../account/accountState';
import './operations.css';

const componentNames: Record<string, string> = {
  schema: 'Схема базы данных', database_write: 'Запись в базу', storage: 'Хранилище', document_files: 'Файлы документов',
  background: 'Обработчик заданий', node: 'Node.js', pdf_worker: 'Чтение PDF', pdf_export: 'Печать PDF', server: 'HTTP-сервис',
};
const jobNames: Array<{ key: JobState; label: string }> = [
  { key: 'queued', label: 'В очереди' }, { key: 'running', label: 'Выполняются' },
  { key: 'cancel_requested', label: 'Отменяются' }, { key: 'failed', label: 'С ошибкой' },
  { key: 'completed', label: 'Завершены' }, { key: 'cancelled', label: 'Отменены' },
];
const unavailableBackup = {
  unconfigured: 'Источник отчёта о резервировании не настроен.',
  missing: 'Отчёт о резервировании отсутствует.',
  unreadable: 'Отчёт о резервировании не удалось прочитать.',
} as const;

function Time({ value }: { value: string }) {
  return <time dateTime={value}>{accountDate(value)}</time>;
}

function Readiness({ status }: { status: OperationsStatus['readiness'] }) {
  return <section className="account-panel" aria-labelledby="operations-health">
    <div className="operations-line">
      <h2 id="operations-health">Готовность компонентов</h2>
      <Tag color={status.status === 'ready' ? 'green' : 'red'}>
        {{ ready: 'Готов', not_ready: 'Есть сбои', unavailable: 'Нет данных' }[status.status]}
      </Tag>
    </div>
    {status.checkedAt && <p className="operations-time">Проверено <Time value={status.checkedAt} /></p>}
    {status.checks.length ? <ul className="operations-checks">
      {status.checks.map(check => <li key={check.name}>
        <div><strong>{componentNames[check.name] ?? check.name}</strong>
          {!check.ready && <code>{check.code}</code>}</div>
        <Tag color={check.ready ? 'green' : 'red'}>{check.ready ? 'Доступен' : 'Недоступен'}</Tag>
      </li>)}
    </ul> : <Alert type="warning" showIcon message="Проверка готовности недоступна." />}
  </section>;
}

function Backup({ backup }: { backup: OperationsBackup }) {
  return <section className="account-panel" aria-labelledby="operations-backup">
    <h2 id="operations-backup">Резервирование</h2>
    {backup.status !== 'available' ? <Alert showIcon type={backup.status === 'unreadable' ? 'error' : 'warning'}
      message={unavailableBackup[backup.status]} /> : <>
      <div className="operations-checks">
        <section className="operations-backup-record">
          <div className="operations-line"><h3>Резервная копия</h3>
            <Tag color={backup.snapshot.status === 'fresh' ? 'green' : backup.snapshot.status === 'stale' ? 'gold' : 'red'}>
              {{ fresh: 'Актуальна', stale: 'Просрочена', failed: 'Проверка не прошла' }[backup.snapshot.status]}
            </Tag></div>
          <dl>
            {'createdAt' in backup.snapshot && <><div><dt>Снимок от</dt><dd><Time value={backup.snapshot.createdAt} /></dd></div>
              <div><dt>Файлов проверено</dt><dd>{backup.snapshot.files}</dd></div></>}
            <div><dt>Проверено</dt><dd><Time value={backup.snapshot.checkedAt} /></dd></div>
            <div><dt>Порог давности</dt><dd>{backup.backupMaxAgeHours} ч</dd></div>
          </dl>
        </section>
        <section className="operations-backup-record">
          <div className="operations-line"><h3>Восстановление</h3>
            <Tag color={backup.restore.status === 'fresh' ? 'green' : backup.restore.status === 'stale' ? 'gold'
              : backup.restore.status === 'failed' ? 'red' : 'default'}>
              {{ fresh: 'Восстановление подтверждено', stale: 'Проверка просрочена', failed: 'Проверка не прошла', unknown: 'Нет отчёта' }[backup.restore.status]}
            </Tag></div>
          <dl>
            {'restoredAt' in backup.restore && <><div><dt>Восстановлено</dt><dd><Time value={backup.restore.restoredAt} /></dd></div>
              <div><dt>Файлов проверено</dt><dd>{backup.restore.files}</dd></div></>}
            {'checkedAt' in backup.restore && <div><dt>Проверено</dt><dd><Time value={backup.restore.checkedAt} /></dd></div>}
            <div><dt>Порог давности</dt><dd>{backup.restoreMaxAgeHours} ч</dd></div>
          </dl>
          {'matchesLatest' in backup.restore && backup.restore.matchesLatest !== null &&
            <p className="operations-time">{backup.restore.matchesLatest
              ? 'Использована указанная резервная копия' : 'Использована предыдущая резервная копия'}</p>}
        </section>
      </div>
      <p className="operations-time">Отчёт составлен <Time value={backup.generatedAt} /></p>
    </>}
  </section>;
}

function Jobs({ jobs }: { jobs: OperationsStatus['jobs'] }) {
  return <section className="account-panel" aria-labelledby="operations-jobs">
    <h2 id="operations-jobs">Фоновые задания</h2>
    {jobs.status === 'available' ? <dl className="operations-job-counts">
      {jobNames.map(({ key, label }) => <div key={key}><dt>{label}</dt><dd>{jobs.counts[key]}</dd></div>)}
    </dl> : <Alert type="warning" showIcon message="Сводка заданий недоступна." />}
  </section>;
}

export default function OperationsPage() {
  const { user } = useAuth(), allowed = user?.role === 'admin';
  const query = useQuery({
    queryKey: ['admin', 'operations', user?.id], enabled: allowed,
    queryFn: async ({ signal }) => (await apiClient.get<OperationsStatus>('/v2/admin/operations', { signal })).data,
  });
  if (!allowed) return <Navigate to="/account" replace />;
  return <main className="account-page operations-page">
    <header className="account-page-title">
      <div><h1>Состояние сервиса</h1>
        {query.data && <p className="operations-time">Обновлено <Time value={query.data.checkedAt} /></p>}</div>
      <Button loading={query.isFetching} onClick={() => { void query.refetch(); }}>Обновить</Button>
    </header>
    {query.isPending ? <Loading /> : query.isError ? <QueryError error={query.error} retry={query.refetch} /> :
      <div className="operations-columns">
        <Readiness status={query.data.readiness} />
        <div className="operations-column"><Backup backup={query.data.backup} /><Jobs jobs={query.data.jobs} /></div>
      </div>}
  </main>;
}
