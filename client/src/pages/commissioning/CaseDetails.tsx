import { useState } from 'react';
import { Alert, Button, Pagination, Tag, Typography } from 'antd';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  commissioningStatusLabels, type CommissioningAttemptDto, type CommissioningCaseDto, type CommissioningCaseStatus,
  type CommissioningSheetSummary,
} from '../../../../server/src/contracts/commissioning';
import { workspaceError } from '../../workspace/api';
import { Loading, QueryError } from '../../workspace/QueryState';
import { documentsApi, saveDownload } from '../documents/api';
import { commissioningApi, commissioningKey } from './api';
import { dateText, signalLabel } from './labels';

const statusColor = { passed: 'green', failed: 'red', retest: 'gold', not_tested: 'default' } as const;
export function StatusTag({ status }: { status: CommissioningCaseStatus['status'] }) {
  return <Tag color={statusColor[status]}>{commissioningStatusLabels[status]}</Tag>;
}

function Result({ project, result }: { project: number; result: CommissioningAttemptDto }) {
  const evidence = result.evidence;
  const download = useMutation({
    mutationFn: () => documentsApi.download(project, evidence!.documentId, evidence!.id),
    onSuccess: blob => saveDownload(blob, evidence!.filename),
  });
  return <div className="commissioning-result">
    <Typography.Text strong className="commissioning-writeup">{result.actual}</Typography.Text>
    <dl className="commissioning-facts">
      <div><dt>Исполнитель</dt><dd>{result.performer.name}</dd></div>
      <div><dt>Выполнено</dt><dd>{dateText(result.performedAt)}</dd></div>
      {result.note && <div><dt>Замечание</dt><dd className="commissioning-writeup">{result.note}</dd></div>}
      {evidence && <div><dt>Свидетельство</dt>
        <dd><Button type="link" className="commissioning-evidence" loading={download.isPending}
          onClick={() => download.mutate()}>{evidence.name} · версия {evidence.versionNumber}</Button></dd></div>}
    </dl>
    {download.isError && <Alert type="warning" showIcon message={workspaceError(download.error).message}
      action={<Button onClick={() => download.mutate()}>Повторить</Button>} />}
  </div>;
}

export function CaseDetails({ sheet, entry }: { sheet: CommissioningSheetSummary; entry: CommissioningCaseDto }) {
  const [history, setHistory] = useState(false);
  const [page, setPage] = useState(1);
  const project = sheet.projectId;
  const limit = 10;
  const query = useQuery({
    queryKey: [...commissioningKey(project), sheet.sheetId, 'attempts', sheet.version, entry.id, page],
    enabled: history,
    queryFn: ({ signal }) => commissioningApi.attempts(project, sheet.sheetId, sheet.version, entry.id, limit, (page - 1) * limit, signal),
  });
  const { basis, attempt } = entry;
  const old = attempt && attempt.sheetVersion !== sheet.version;
  return <div className="commissioning-case">
    <StatusTag status={entry.status} />
    <section><Typography.Title level={5}>Ожидаемый результат</Typography.Title>
      <Typography.Paragraph className="commissioning-writeup">{basis.item.expected}</Typography.Paragraph></section>
    {(basis.signal || basis.circuit || basis.requirement) && <dl className="commissioning-facts commissioning-links">
      {basis.signal && <div><dt>Сигнал выпуска</dt><dd>{signalLabel(basis.signal)}</dd></div>}
      {basis.circuit && <div><dt>Цепь подключения</dt><dd><Link to={`/projects/${project}/wiring/circuit/${basis.circuit.id}`}>{basis.circuit.label}</Link></dd></div>}
      {basis.requirement && <div><dt>Требование контура</dt>
        <dd><Link to={`/projects/${project}/control-loops/${basis.requirement.loopId}?version=${basis.requirement.version}`}>
          {basis.requirement.code} · {basis.requirement.rule.name} · версия {basis.requirement.version}
        </Link></dd></div>}
    </dl>}
    {attempt && <section>
      <Typography.Title level={5}>{old ? `Результат из версии ${attempt.sheetVersion}` : 'Последний результат'}</Typography.Title>
      {entry.status === 'retest' && <Alert type="warning" showIcon message="Связанные данные изменились. Пункт требует повторной проверки." />}
      <Result project={project} result={attempt} />
    </section>}
    <div>
      <Button onClick={() => setHistory(value => !value)}>{history ? 'Скрыть попытки' : 'История попыток'}</Button>
      {history && (query.isPending ? <Loading /> : query.isError ? <QueryError error={query.error} retry={query.refetch} /> : <>
        {!query.data.items.length ? <p>В этой версии ещё нет попыток.</p> : <ol className="commissioning-attempts">
          {query.data.items.map(result => <li key={result.id}>
            <div className="commissioning-line"><strong>Попытка {result.sequence}</strong><StatusTag status={result.outcome} /></div>
            <Result project={project} result={result} />
          </li>)}
        </ol>}
        {query.data.total > limit && <Pagination size="small" current={page} pageSize={limit} total={query.data.total}
          showSizeChanger={false} onChange={setPage} />}
      </>)}
    </div>
  </div>;
}
