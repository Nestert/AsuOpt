import { useCallback, useRef, useState } from 'react';
import { Alert, App, Button, Card, Drawer, Pagination, Select, Space, Tag, Typography } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  commissioningAttemptSchema, commissioningCreateSchema, commissioningIdSchema, commissioningStageLabels, commissioningStageSchema,
  commissioningStatusLabels, commissioningStatusSchema, commissioningVersionNumber, commissioningVersionSchema,
  type CommissioningAttemptDto, type CommissioningCaseDto, type CommissioningPlanContent, type CommissioningSheetDto,
  type CommissioningSheetSummary, type CommissioningStage, type CreateCommissioning, type RecordCommissioningAttempt,
  type ReviseCommissioning,
} from '../../../../server/src/contracts/commissioning';
import { useAuth } from '../../contexts/AuthContext';
import { useProject } from '../../contexts/ProjectContext';
import { workspaceError } from '../../workspace/api';
import { Loading, NoData, QueryError } from '../../workspace/QueryState';
import { newRequestKey, saveDownload } from '../documents/api';
import { useIoGuard } from '../ioPlacement/useIoGuard';
import { commissioningApi, commissioningHref, commissioningKey } from './api';
import { AttemptEditor } from './AttemptEditor';
import { CaseDetails, StatusTag } from './CaseDetails';
import { dateText, releaseLabel } from './labels';
import { SheetEditor } from './SheetEditor';
import './commissioning.css';

const size = 25, historySize = 10;
const stages = [{ value: 'all', label: 'Все этапы' }, ...Object.entries(commissioningStageLabels).map(([value, label]) => ({ value, label }))];
const statuses = [{ value: 'all', label: 'Все статусы' }, ...Object.entries(commissioningStatusLabels).map(([value, label]) => ({ value, label }))];
const pageNumber = (value: string | null) => Math.min(100000, Math.max(1, Number.parseInt(value ?? '', 10) || 1));
type Write = { kind: 'create'; body: CreateCommissioning } | { kind: 'revise'; body: ReviseCommissioning }
  | { kind: 'attempt'; caseId: string; body: RecordCommissioningAttempt };
type Draft = { kind: 'create' } | { kind: 'revise'; sheet: CommissioningSheetDto }
  | { kind: 'attempt'; version: number; entry: CommissioningCaseDto };
type WriteError = { messages: string[]; uncertain?: boolean };

function Screen({ project, sheetId, writable }: { project: number; sheetId?: string; writable: boolean }) {
  const navigate = useNavigate(), cache = useQueryClient(), { message } = App.useApp(), { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const [draft, setDraft] = useState<Draft>();
  const [error, setError] = useState<WriteError>();
  const [history, setHistory] = useState(false);
  const [historyPage, setHistoryPage] = useState(1);
  const pending = useRef<Write | undefined>(undefined);
  const restoreFocus = useRef(false);
  const recordButton = useCallback((node: HTMLButtonElement | HTMLAnchorElement | null) => {
    if (node && restoreFocus.current) {
      restoreFocus.current = false;
      node.focus();
    }
  }, []);
  const guard = useIoGuard('испытания');
  const base = commissioningKey(project), root = commissioningHref(project);
  const stage = commissioningStageSchema.safeParse(params.get('stage')).data;
  const status = commissioningStatusSchema.safeParse(params.get('status')).data;
  const version = commissioningVersionNumber.safeParse(params.get('version')).data;
  const caseId = commissioningIdSchema.safeParse(params.get('case')).data;
  const page = pageNumber(params.get('page'));
  const casePage = pageNumber(params.get('casePage'));
  const sheetKey = [...base, sheetId, 'detail', version ?? 'latest'];
  const list = useQuery({
    queryKey: [...base, 'list', stage, page], enabled: !sheetId,
    queryFn: ({ signal }) => commissioningApi.list(project, { stage, limit: size, offset: (page - 1) * size }, signal),
  });
  const detail = useQuery({
    queryKey: sheetKey, enabled: !!sheetId,
    queryFn: ({ signal }) => commissioningApi.detail(project, sheetId!, version, signal),
  });
  const versions = useQuery({
    queryKey: [...base, sheetId, 'history', historyPage], enabled: !!sheetId && history,
    queryFn: ({ signal }) => commissioningApi.versions(project, sheetId!, historySize, (historyPage - 1) * historySize, signal),
  });
  const send = useMutation({
    mutationFn: async (command: Write): Promise<CommissioningSheetSummary | CommissioningAttemptDto> => {
      if (command.kind === 'create') return commissioningApi.create(project, command.body);
      if (command.kind === 'revise') return commissioningApi.revise(project, sheetId!, command.body);
      return commissioningApi.record(project, sheetId!, command.caseId, command.body);
    },
    onError: failure => {
      guard.end();
      const response = (failure as { response?: { status?: number } }).response;
      const uncertain = !response || (response.status ?? 0) >= 500;
      const info = workspaceError(failure);
      setError({ uncertain, messages: uncertain ? ['Ответ не получен. Повторите исходное сохранение.']
        : [info.message, ...Object.values(info.fieldErrors ?? {}).flat()] });
      if (response?.status === 409) void cache.invalidateQueries({ queryKey: [...base, sheetId] });
    },
    onSuccess: (result, command) => {
      if (command.kind === 'attempt' && 'outcome' in result) {
        cache.setQueryData<CommissioningSheetDto>(sheetKey, sheet => !sheet || sheet.version !== result.sheetVersion ? sheet : {
          ...sheet, cases: sheet.cases.map(entry => entry.id === result.caseId ? { ...entry, status: result.outcome, attempt: result } : entry),
        });
      }
      pending.current = undefined;
      void cache.invalidateQueries({ queryKey: base });
      guard.complete(() => {
        setError(undefined);
        setDraft(undefined);
        if (command.kind === 'create') void navigate(sheetHref(result.sheetId));
        if (command.kind === 'attempt') restoreFocus.current = true;
      });
      void message.success(command.kind === 'attempt' ? 'Результат сохранён' : 'Лист сохранён');
    },
  });
  const download = useMutation({
    mutationFn: (sheet: CommissioningSheetSummary) => commissioningApi.export(project, sheet.sheetId, sheet.version),
    onSuccess: (blob, sheet) => saveDownload(blob, `commissioning-${sheet.sheetId}-v${sheet.version}.xlsx`),
  });

  function sheetHref(id?: string, options?: { version?: number; caseId?: string; preserveCasePage?: boolean }) {
    const next = new URLSearchParams();
    if (stage) next.set('stage', stage);
    if (page > 1) next.set('page', String(page));
    if (id && status) next.set('status', status);
    if (id && options?.preserveCasePage && casePage > 1) next.set('casePage', String(casePage));
    if (options?.version !== undefined) next.set('version', String(options.version));
    if (options?.caseId) next.set('case', options.caseId);
    return root + (id ? '/' + id : '') + (next.size ? '?' + next.toString() : '');
  }
  function changeParams(entries: Record<string, string | undefined>) {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(entries)) {
      if (value !== undefined) next.set(key, value); else next.delete(key);
    }
    setParams(next);
  }
  function start(next: Draft) { setError(undefined); setDraft(next); }
  function clearDraft() { setDraft(undefined); setError(undefined); pending.current = undefined; }
  function save(command: Write) {
    if (guard.busy || !writable) return;
    guard.begin();
    setError(undefined);
    pending.current = command;
    send.mutate(command);
  }
  function saveSheet(chosenStage: CommissioningStage, content: CommissioningPlanContent) {
    if (draft?.kind === 'create') {
      const result = commissioningCreateSchema.safeParse({ requestKey: newRequestKey(), stage: chosenStage, content });
      if (result.success) save({ kind: 'create', body: result.data });
      else setError({ messages: result.error.issues.map(issue => issue.message) });
    } else if (draft?.kind === 'revise') {
      const result = commissioningVersionSchema.safeParse({ requestKey: newRequestKey(), expectedVersion: draft.sheet.version, content });
      if (result.success) save({ kind: 'revise', body: result.data });
      else setError({ messages: result.error.issues.map(issue => issue.message) });
    }
  }
  const errorPanel = error && <Alert type="error" showIcon message={error.messages[0]}
    description={error.messages.length > 1 ? <ul>{error.messages.slice(1).map((item, index) => <li key={index}>{item}</li>)}</ul> : undefined}
    action={error.uncertain && <Button disabled={!writable || guard.busy} loading={guard.busy}
      onClick={() => { if (pending.current) save(pending.current); }}>Повторить сохранение</Button>} />;
  const sheetDraft = draft && draft.kind !== 'attempt' ? draft : undefined;
  const staleSheet = draft?.kind === 'revise' && (version !== undefined || detail.data?.version !== draft.sheet.version);
  const formId = 'commissioning-sheet-form', attemptFormId = 'commissioning-attempt-form';
  const editor = <Drawer title={sheetDraft?.kind === 'revise' ? 'Новая версия листа' : 'Новый лист'} width={740}
    styles={{ wrapper: { maxWidth: '100vw' } }}
    open={!!sheetDraft && writable} destroyOnClose onClose={() => guard.leave(clearDraft)}
    footer={<Space wrap>
      <Button onClick={() => guard.leave(clearDraft)} disabled={guard.busy}>Отмена</Button>
      <Button type="primary" htmlType="submit" form={formId} loading={guard.busy} disabled={staleSheet || !!error?.uncertain}>Сохранить лист</Button>
    </Space>}>
    <div className="commissioning-drawer">
      {errorPanel}
      {staleSheet && <Alert type="warning" showIcon message="Лист изменился. Откройте редактор заново." />}
      {sheetDraft && <SheetEditor project={project} sheet={sheetDraft.kind === 'revise' ? sheetDraft.sheet : undefined}
        formId={formId} disabled={guard.busy || !!error?.uncertain} onDirty={() => guard.setDirty(true)} onSave={saveSheet} />}
    </div>
  </Drawer>;

  if (!sheetId) return <main className="page commissioning-page">
    <header className="commissioning-line"><Typography.Title level={3}>Испытания</Typography.Title>
      {writable && <Button type="primary" onClick={() => start({ kind: 'create' })}>Новый лист</Button>}</header>
    <Card size="small" title="Листы FAT, SAT и пусконаладки">
      <div className="commissioning-filters">
        <Select aria-label="Этап испытаний" options={stages} value={stage ?? 'all'}
          onChange={value => changeParams({ stage: value === 'all' ? undefined : value, page: undefined })} />
      </div>
      {list.isPending ? <Loading /> : list.isError ? <QueryError error={list.error} retry={list.refetch} /> : <>
        {list.data.items.length ? <ul className="commissioning-register">{list.data.items.map(sheet => <li key={sheet.sheetId}>
          <div><Link to={sheetHref(sheet.sheetId)}>{sheet.name}</Link><Typography.Text type="secondary">{releaseLabel(sheet.release)}</Typography.Text></div>
          <Space wrap><Tag>{commissioningStageLabels[sheet.stage]}</Tag><span>Версия {sheet.version}</span></Space>
        </li>)}</ul> : <NoData description={stage ? 'На этом этапе листов пока нет' : 'Листов испытаний пока нет'} />}
        {list.data.total > size && <Pagination size="small" current={page} pageSize={size} total={list.data.total} showSizeChanger={false}
          onChange={next => changeParams({ page: next > 1 ? String(next) : undefined })} />}
      </>}
    </Card>
    {editor}
  </main>;

  const sheet = detail.data;
  const selected = sheet?.cases.find(entry => entry.id === caseId);
  const attemptDraft = draft?.kind === 'attempt' ? draft : undefined;
  const staleAttempt = attemptDraft && (sheet?.version !== attemptDraft.version
    || selected?.id !== attemptDraft.entry.id || selected?.attempt?.id !== attemptDraft.entry.attempt?.id);
  const cases = sheet?.cases.filter(entry => !status || entry.status === status) ?? [];
  const visible = cases.slice((casePage - 1) * size, casePage * size);
  const canRecord = writable && version === undefined && !!sheet && !!selected;
  const closeCase = () => guard.leave(() => {
    clearDraft();
    void navigate(sheetHref(sheetId, { version, preserveCasePage: true }), { replace: true });
  });
  return <main className="page commissioning-page">
    <header className="commissioning-line">
      <div><Link to={sheetHref()}>К листам испытаний</Link>
        <Typography.Title level={3}>{sheet?.name ?? 'Лист испытаний'}</Typography.Title>
        {sheet && <Space wrap><Tag>{commissioningStageLabels[sheet.stage]}</Tag><Tag>Версия {sheet.version}</Tag>
          <Link to={`/projects/${project}/revisions/${sheet.release.id}`}>{releaseLabel(sheet.release)}</Link></Space>}</div>
      {sheet && <Space wrap>
        {version !== undefined && <Link to={sheetHref(sheetId)}>Текущая версия</Link>}
        <Button loading={download.isPending} onClick={() => download.mutate(sheet)}>Протокол XLSX</Button>
        {writable && version === undefined && <Button type="primary" onClick={() => start({ kind: 'revise', sheet })}>Новая версия</Button>}
      </Space>}
    </header>
    {download.isError && sheet && <Alert type="error" showIcon message={workspaceError(download.error).message}
      action={<Button onClick={() => download.mutate(sheet)}>Повторить</Button>} />}
    {detail.isPending ? <Loading /> : detail.isError ? <QueryError error={detail.error} retry={detail.refetch} /> : sheet && <>
      <Card size="small" title="Пункты проверки">
        <div className="commissioning-filters">
          <Select aria-label="Статус проверки" options={statuses} value={status ?? 'all'}
            onChange={value => changeParams({ status: value === 'all' ? undefined : value, casePage: undefined })} />
        </div>
        {visible.length ? <ul className="commissioning-register commissioning-register-cases">{visible.map(entry => <li key={entry.id}>
          <div><Link to={sheetHref(sheetId, { version, caseId: entry.id, preserveCasePage: true })}>{entry.basis.item.name}</Link>
            <span className="commissioning-excerpt">{entry.basis.item.expected}</span></div>
          <div>{entry.attempt && <span className="commissioning-excerpt">{entry.status === 'retest' && 'Прежний результат · '}{entry.attempt.actual}</span>}</div>
          <StatusTag status={entry.status} />
        </li>)}</ul> : <NoData description="По этому фильтру пунктов нет" />}
        {cases.length > size && <Pagination size="small" current={casePage} pageSize={size} total={cases.length} showSizeChanger={false}
          onChange={next => changeParams({ casePage: next > 1 ? String(next) : undefined })} />}
      </Card>
      <Card size="small" title="История листа">
        <Button onClick={() => setHistory(value => !value)}>{history ? 'Скрыть версии' : 'Показать версии'}</Button>
        {history && (versions.isPending ? <Loading /> : versions.isError ? <QueryError error={versions.error} retry={versions.refetch} /> : <>
          <ul className="commissioning-register">{versions.data.items.map(item => <li key={item.id}>
            <Link to={sheetHref(sheetId, { version: item.version })}>Версия {item.version}</Link>
            <span>{releaseLabel(item.release)} · {dateText(item.createdAt)}</span>
          </li>)}</ul>
          {versions.data.total > historySize && <Pagination size="small" current={historyPage} pageSize={historySize} total={versions.data.total}
            showSizeChanger={false} onChange={setHistoryPage} />}
        </>)}
      </Card>
    </>}
    {editor}
    <Drawer title={selected?.basis.item.name ?? 'Пункт проверки'} width={640} styles={{ wrapper: { maxWidth: '100vw' } }} open={!!caseId && !!sheet}
      destroyOnClose onClose={closeCase}
      footer={canRecord && <Space wrap>{attemptDraft ? <>
        <Button onClick={() => guard.leave(() => { restoreFocus.current = true; clearDraft(); })} disabled={guard.busy}>Отмена</Button>
        <Button type="primary" htmlType="submit" form={attemptFormId} loading={guard.busy}
          disabled={staleAttempt || !!error?.uncertain}>Сохранить результат</Button>
      </> : <Button ref={recordButton} type="primary" onClick={() => start({ kind: 'attempt', version: sheet.version, entry: selected })}>Записать результат</Button>}</Space>}>
      {sheet && selected ? <div className="commissioning-drawer">
        <CaseDetails key={`${sheet.version}/${selected.id}`} sheet={sheet} entry={selected} />
        {attemptDraft && canRecord && <>
          <Typography.Title level={5}>Новая попытка</Typography.Title>
          {errorPanel}
          {staleAttempt && <Alert type="warning" showIcon message="Данные изменились. Откройте форму заново." />}
          <AttemptEditor project={project} performer={user ?? undefined} formId={attemptFormId}
            disabled={guard.busy || !!error?.uncertain} onDirty={() => guard.setDirty(true)} onSave={result => {
              const parsed = commissioningAttemptSchema.safeParse({
                ...result, expectedVersion: attemptDraft.version, expectedAttemptId: attemptDraft.entry.attempt?.id ?? null, requestKey: newRequestKey(),
              });
              if (parsed.success && !staleAttempt) save({ kind: 'attempt', caseId: attemptDraft.entry.id, body: parsed.data });
              else if (!parsed.success) setError({ messages: parsed.error.issues.map(issue => issue.message) });
            }} />
        </>}
      </div> : <NoData description="Пункт не найден в этой версии" />}
    </Drawer>
  </main>;
}

export default function CommissioningPage() {
  const { currentProject } = useProject(), { sheetId } = useParams();
  if (!currentProject) return <Loading />;
  const parsed = commissioningIdSchema.safeParse(sheetId);
  if (sheetId && !parsed.success) return <main className="page"><NoData description="Лист испытаний не найден" /></main>;
  const writable = currentProject.status !== 'archived' && (currentProject.role === 'owner' || currentProject.role === 'editor');
  return <Screen key={`${currentProject.id}/${sheetId ?? ''}`} project={currentProject.id} sheetId={parsed.data} writable={writable} />;
}
