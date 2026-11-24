import { useRef, useState } from 'react';
import { Alert, App, Button, Card, Form, Input, Pagination, Space, Tag, Typography } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  controlLoopCreateSchema, controlLoopIdSchema, controlLoopReviewSchema, controlLoopSaveSchema, controlLoopVersionSchema,
  type ControlLoopReview, type ControlLoopVersion, type CreateControlLoop, type ReviewControlLoop, type SaveControlLoop,
} from '../../../../server/src/contracts/controlLoops';
import { useProject } from '../../contexts/ProjectContext';
import { projectKey, workspaceError } from '../../workspace/api';
import { Loading, NoData, QueryError } from '../../workspace/QueryState';
import { newRequestKey, saveDownload } from '../documents/api';
import { useIoGuard } from '../ioPlacement/useIoGuard';
import { controlLoopsApi } from './api';
import { loopContent, LoopEditor, type LoopFields } from './LoopEditor';
import { issueText, LoopVersionView } from './LoopVersionView';
import './controlLoops.css';

const limit = 25;
const dateText = (value: string) => new Date(value).toLocaleString('ru-RU');
type Write = { kind: 'create'; body: CreateControlLoop } | { kind: 'save'; body: SaveControlLoop } | { kind: 'review'; body: ReviewControlLoop };
type Draft = { kind: 'create' } | { kind: 'save'; version: ControlLoopVersion }
  | { kind: 'review'; expectedVersion: number; checkToken: string };

function Controls({ project, loopId, mayWrite }: { project: number; loopId?: string; mayWrite: boolean }) {
  const { message } = App.useApp(), navigate = useNavigate(), queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [draft, setDraft] = useState<Draft>();
  const [error, setError] = useState<{ messages: string[]; uncertain?: boolean }>();
  const [issuePage, setIssuePage] = useState(1);
  const [showHistory, setShowHistory] = useState(false), [historyPage, setHistoryPage] = useState(1);
  const pending = useRef<Write | undefined>(undefined);
  const guard = useIoGuard('контура');
  const root = `/projects/${project}/control-loops`, base = [...projectKey(project), 'control-loops'];
  const nameSearch = (params.get('q') ?? '').trim().slice(0, 120);
  const page = Math.min(100000, Math.max(1, Number.parseInt(params.get('page') ?? '', 10) || 1));
  const versionValue = controlLoopVersionSchema.safeParse(params.get('version'));
  const version = versionValue.success ? versionValue.data : undefined;
  const detail = useQuery({ queryKey: [...base, loopId], enabled: !!loopId,
    queryFn: ({ signal }) => controlLoopsApi.detail(project, loopId!, signal) });
  const saved = useQuery({ queryKey: [...base, loopId, 'version', version], enabled: !!loopId && !!version,
    queryFn: ({ signal }) => controlLoopsApi.historical(project, loopId!, version!, signal) });
  const loops = useQuery({ queryKey: [...base, 'list', nameSearch, page], enabled: !loopId,
    queryFn: ({ signal }) => controlLoopsApi.list(project, { q: nameSearch, limit, offset: limit * (page - 1) }, signal) });
  const history = useQuery({ queryKey: [...base, loopId, 'history', historyPage], enabled: !!loopId && showHistory,
    queryFn: ({ signal }) => controlLoopsApi.versions(project, loopId!, (historyPage - 1) * 10, signal) });
  const queue = useMutation({
    mutationFn: async (request: Write): Promise<ControlLoopVersion | ControlLoopReview> => {
      if (request.kind === 'create') return controlLoopsApi.create(project, request.body);
      if (request.kind === 'save') return controlLoopsApi.save(project, loopId!, request.body);
      return controlLoopsApi.review(project, loopId!, request.body);
    },
    onSuccess: (result, request) => {
      pending.current = undefined;
      void queryClient.invalidateQueries({ queryKey: base });
      guard.complete(() => {
        setError(undefined);
        setDraft(undefined);
        if (request.kind === 'create') void navigate(loopPath(result.loopId));
      });
      void message.success(request.kind === 'review' ? 'Проверка подтверждена' : 'Версия сохранена');
    },
    onError: error => {
      guard.end();
      const uncertain = !(error as { response?: unknown }).response;
      const details = workspaceError(error);
      setError({ uncertain, messages: uncertain ? ['Ответ не получен. Повторите исходный запрос.'] :
        [details.message, ...Object.values(details.fieldErrors ?? {}).flat()] });
    },
  });
  const exportFile = useMutation({
    mutationFn: (target: ControlLoopVersion) => controlLoopsApi.export(project, target.loopId, target.version),
    onSuccess: (blob, target) => saveDownload(blob, `loop-${target.loopId}-v${target.version}.xlsx`),
    onError: error => { void message.error(workspaceError(error).message); },
  });

  function listParams() {
    const selected = new URLSearchParams();
    if (nameSearch) selected.set('q', nameSearch);
    if (page > 1) selected.set('page', String(page));
    return selected;
  }
  function loopPath(id?: string, savedVersion?: number) {
    const selected = listParams();
    if (savedVersion) selected.set('version', String(savedVersion));
    return root + (id ? '/' + id : '') + (selected.size ? '?' + selected.toString() : '');
  }
  function send(request: Write) {
    if (!mayWrite || guard.busy) return;
    pending.current = request;
    setError(undefined);
    guard.begin();
    queue.mutate(request);
  }
  function saveVersion(fields: LoopFields) {
    if (draft?.kind === 'create') {
      const parsed = controlLoopCreateSchema.safeParse({ code: fields.code, content: loopContent(fields), requestKey: newRequestKey() });
      if (parsed.success) send({ kind: 'create', body: parsed.data });
      else setError({ messages: parsed.error.issues.map(issue => issue.message) });
    } else if (draft?.kind === 'save') {
      const parsed = controlLoopSaveSchema.safeParse({ expectedVersion: draft.version.version, content: loopContent(fields), requestKey: newRequestKey() });
      if (parsed.success) send({ kind: 'save', body: parsed.data });
      else setError({ messages: parsed.error.issues.map(issue => issue.message) });
    }
  }
  const cancel = () => guard.leave(() => { setDraft(undefined); setError(undefined); pending.current = undefined; });
  const start = (value: Draft) => { setError(undefined); setDraft(value); };
  const attemptError = error && <Alert type="error" showIcon message={error.messages[0]}
    description={error.messages.length > 1 ? <ul className="loop-issues">{error.messages.slice(1).map((entry, index) => <li key={index}>{entry}</li>)}</ul> : undefined}
    action={error.uncertain && <Button loading={guard.busy} disabled={!mayWrite}
      onClick={() => { if (pending.current) send(pending.current); }}>Повторить сохранение</Button>} />;
  const editor = mayWrite && draft && draft.kind !== 'review' && <LoopEditor project={project}
    version={draft.kind === 'save' ? draft.version : undefined} busy={guard.busy} locked={!!error?.uncertain}
    onDirty={() => guard.setDirty(true)} onSave={saveVersion} onCancel={cancel} />;

  if (!loopId) return <main className="page control-loops-page">
    <header className="loop-title">
      <Typography.Title level={3}>Контуры и блокировки</Typography.Title>
      {mayWrite && !draft && <Button type="primary" onClick={() => start({ kind: 'create' })}>Новый контур</Button>}
    </header>
    {attemptError}
    {editor || <Card size="small">
      <Input.Search className="loop-search" aria-label="Поиск контуров" key={nameSearch} defaultValue={nameSearch} allowClear maxLength={120}
        placeholder="Обозначение или наименование" onSearch={value => { setParams(value.trim() ? { q: value.trim() } : {}); }} />
      {loops.isPending ? <Loading /> : loops.isError ? <QueryError error={loops.error} retry={loops.refetch} /> : <>
        {loops.data.items.length ? <ul className="loop-list">{loops.data.items.map(row => <li key={row.id}>
          <Link to={loopPath(row.id)}>{row.code}</Link><span>{row.name}</span><Tag>Версия {row.version}</Tag>
        </li>)}</ul> : <NoData description={nameSearch ? 'Контуры по этому запросу отсутствуют' : 'Проект пока без контуров'} />}
        {loops.data.total > limit && <Pagination size="small" current={page} pageSize={limit} total={loops.data.total} showSizeChanger={false}
          onChange={next => { const selected = listParams(); if (next > 1) selected.set('page', String(next)); else selected.delete('page'); setParams(selected); }} />}
      </>}
    </Card>}
  </main>;

  const activeQuery = version ? saved : detail;
  const revision = activeQuery.data?.revision;
  const issues = version ? [] : detail.data?.issues ?? [];
  const foundReview = !version ? detail.data?.review : null;
  const issueCount = 8;
  const displayedIssues = issues.slice((issuePage - 1) * issueCount, issuePage * issueCount);
  const hasConflict = draft?.kind === 'save' && detail.data?.revision.version !== draft.version.version;
  const checkChanged = draft?.kind === 'review' && draft.checkToken !== detail.data?.checkToken;
  return <main className="page control-loops-page">
    <header className="loop-title">
      <div><Link to={loopPath()}>К контурам</Link>
        <Typography.Title level={3}>{revision?.code ?? 'Контур'}</Typography.Title>
        {revision && <Space wrap><Typography.Text>{revision.content.name}</Typography.Text><Tag>Версия {revision.version}</Tag></Space>}
      </div>
      <Space wrap>
        {version && <Link to={loopPath(loopId)}>Текущая версия</Link>}
        {revision && <Button onClick={() => exportFile.mutate(revision)} loading={exportFile.isPending}>Экспорт XLSX</Button>}
        {mayWrite && !version && revision && !draft && <Button type="primary" onClick={() => start({ kind: 'save', version: revision })}>Новая версия</Button>}
      </Space>
    </header>
    {attemptError}
    {hasConflict && <Alert type="warning" showIcon message="Версия контура изменена. Откройте актуальные данные перед редактированием." />}
    {editor || (activeQuery.isPending ? <Loading /> : activeQuery.isError ? <QueryError error={activeQuery.error} retry={activeQuery.refetch} /> : revision && <>
      {!version && <Card size="small" title="Инженерная проверка">
        <Space direction="vertical" size={9}>
          {issues.length > 0 ? <Alert type="warning" showIcon message={`Замечания · ${issues.length}`} description={<>
            <ul className="loop-issues">{displayedIssues.map((issue, index) => <li key={index}>{issueText(issue, revision)}</li>)}</ul>
            {issues.length > issueCount && <Pagination size="small" current={issuePage} pageSize={issueCount} showSizeChanger={false}
              total={issues.length} onChange={setIssuePage} />}
          </>} /> : foundReview ? <Alert type="success" showIcon message="Проверка подтверждена"
            description={`${foundReview.note} · пользователь № ${foundReview.actorId} · ${dateText(foundReview.reviewedAt)}`} />
            : <Typography.Text>Ожидает проверки инженером</Typography.Text>}
          <Space wrap>
            <Button onClick={() => { setIssuePage(1); void detail.refetch(); }} loading={detail.isRefetching} disabled={guard.busy}>Обновить проверку</Button>
            {mayWrite && !foundReview && !draft && detail.data && <Button disabled={issues.length > 0} onClick={() =>
              start({ kind: 'review', expectedVersion: revision.version, checkToken: detail.data!.checkToken })
            }>Подтвердить проверку</Button>}
          </Space>
          {mayWrite && draft?.kind === 'review' && <Form layout="vertical" disabled={guard.busy || !!error?.uncertain}
            onValuesChange={() => guard.setDirty(true)} onFinish={({ note }: { note: string }) => {
              if (checkChanged) return;
              const { expectedVersion, checkToken } = draft;
              const parsed = controlLoopReviewSchema.safeParse({ note, expectedVersion, checkToken, requestKey: newRequestKey() });
              if (parsed.success) send({ kind: 'review', body: parsed.data });
              else setError({ messages: parsed.error.issues.map(issue => issue.message) });
            }}>
            <Form.Item name="note" label="Обоснование проверки" rules={[{ required: true, whitespace: true }]}><Input.TextArea rows={3} maxLength={2000} /></Form.Item>
            {checkChanged && <Alert type="warning" message="Данные проверки изменились. Откройте подтверждение заново." />}
            <Space wrap><Button type="primary" htmlType="submit" loading={guard.busy} disabled={checkChanged}>Сохранить подтверждение</Button><Button onClick={cancel}>Отмена</Button></Space>
          </Form>}
        </Space>
      </Card>}
      <LoopVersionView revision={revision} historical={!!version} />
      {version && saved.data && <Card size="small" title="Подтверждения версии">
        {saved.data.reviews.length ? <ul className="loop-history">{saved.data.reviews.map(review => <li key={review.id}>
          {review.note} · пользователь № {review.actorId} · {dateText(review.reviewedAt)}
        </li>)}</ul> : 'Подтверждений пока нет'}
      </Card>}
      <Card size="small" title="История версий">
        <Button onClick={() => setShowHistory(!showHistory)}>{showHistory ? 'Скрыть версии' : 'Показать версии'}</Button>
        {showHistory && (history.isPending ? <Loading /> : history.isError ? <QueryError error={history.error} retry={history.refetch} /> : <>
          <ul className="loop-history">{history.data.items.map(item => <li key={item.id}>
            <Link to={loopPath(loopId, item.version)}>Версия {item.version}</Link> · {dateText(item.createdAt)}
          </li>)}</ul>
          {history.data.total > 10 && <Pagination size="small" current={historyPage} pageSize={10} total={history.data.total}
            showSizeChanger={false} onChange={setHistoryPage} />}
        </>)}
      </Card>
    </>)}
  </main>;
}

export default function ControlLoopsPage() {
  const { currentProject } = useProject(), { loopId } = useParams();
  if (!currentProject) return <Loading />;
  const parsed = controlLoopIdSchema.safeParse(loopId);
  if (loopId && !parsed.success) return <main className="page"><NoData description="Контур не найден" /></main>;
  const mayWrite = currentProject.status !== 'archived' && (currentProject.role === 'owner' || currentProject.role === 'editor');
  return <Controls key={`${currentProject.id}/${loopId ?? ''}`} project={currentProject.id} loopId={parsed.data} mayWrite={mayWrite} />;
}
