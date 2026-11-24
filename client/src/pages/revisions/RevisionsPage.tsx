import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Modal, Pagination, Space, Typography } from 'antd';
import { DownloadOutlined, PlusOutlined } from '@ant-design/icons';
import { Link, useBeforeUnload, useBlocker, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { useProject } from '../../contexts/ProjectContext';
import { workspaceError, type WorkspaceError } from '../../workspace/api';
import { Loading, NoData, QueryError } from '../../workspace/QueryState';
import { revisionIdSchema } from '../../../../server/src/contracts/revisions';
import { saveDownload } from '../documents/api';
import { revisionsApi, type CreateRevisionInput, type RevisionFileDto, type RevisionSummaryDto } from './api';
import { readRevisionDraft, removeRevisionDraft, revisionDraftKey, saveRevisionDraft } from './draft';
import RevisionCompare from './RevisionCompare';
import RelatedReleasePicker from './RelatedReleasePicker';
import RevisionCreateForm from './RevisionCreateForm';
import { RevisionEngineeringExchange } from '../exchange/EngineeringExchange';
import { ReleasePackageAction } from './ReleasePackage';
import './revisions.css';

const limit = 25;
const basePath = (project: number) => `/projects/${project}/revisions`;
const date = (value: string) => new Date(value).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' });
const size = (bytes: number) => bytes < 1024 ? `${bytes} Б` : bytes < 1048576 ? `${(bytes / 1024).toFixed(1)} КиБ` : `${(bytes / 1048576).toFixed(1)} МиБ`;
function asId(raw: string | null | undefined) {
  const value = revisionIdSchema.safeParse(raw);
  return value.success ? value.data : undefined;
}

function Registry({ items, active, selected, onUse, onCompare, project, url }: {
  items: RevisionSummaryDto[]; active?: string; selected?: string; onUse: (_id: string) => void;
  onCompare: (_id: string) => void; project: number; url: URLSearchParams;
}) {
  const search = new URLSearchParams(url);
  search.delete('compare');
  search.delete('targetProject');
  return <ul className="revision-registry">
    {items.map(item => <li key={item.id} className={active === item.id ? 'revision-registry-active' : undefined}>
      <div className="revision-registry-name">
        <span className="revision-index">№{item.number}</span>
        <div><Link to={{ pathname: `${basePath(project)}/${item.id}`, search: search.toString() }} className="revision-wrap" aria-current={active === item.id ? 'page' : undefined}>{item.name}</Link>
          <span className="revision-wrap revision-meta">{date(item.createdAt)} · {item.author.name} · Файлов: {item.fileCount}</span></div>
      </div>
      {selected && selected !== item.id ? <Button size="small" onClick={() => onCompare(item.id)} aria-label={`Сравнить с выпуском №${item.number}`}>Сравнить с этим</Button>
        : <Button size="small" onClick={() => onUse(item.id)} aria-pressed={selected === item.id} aria-label={`Выбрать исходный выпуск №${item.number}`}>{selected === item.id ? 'Исходный выпуск' : 'Выбрать исходным'}</Button>}
    </li>)}
  </ul>;
}

export default function RevisionsPage() {
  const { currentProjectId, currentProject, projects } = useProject();
  const { user } = useAuth();
  const project = currentProjectId!, archived = currentProject?.status === 'archived', readonly = archived || currentProject?.role === 'reader';
  const storageKey = revisionDraftKey(project, user!.id);
  const { revisionId: rawId } = useParams();
  const [url, setUrl] = useSearchParams();
  const detailId = asId(rawId), selected = asId(url.get('base'));
  const comparison = asId(url.get('compare')), target = comparison === detailId ? undefined : comparison;
  const rawTargetProject = url.get('targetProject'), targetNumber = Number(rawTargetProject);
  const validTargetProject = rawTargetProject !== null && /^\d+$/.test(rawTargetProject) && Number.isSafeInteger(targetNumber) && targetNumber > 0 && targetNumber !== project;
  const targetProjectId = validTargetProject ? targetNumber : undefined;
  const invalidTargetProject = rawTargetProject !== null && !validTargetProject;
  const pageValue = Number(url.get('page'));
  const page = Number.isSafeInteger(pageValue) && pageValue >= 1 && pageValue <= 1000000 ? pageValue : 1;
  const navigate = useNavigate(), cache = useQueryClient(), { message } = App.useApp();
  const [editing, setEditing] = useState(false), [dirty, setDirty] = useState(false), [error, setError] = useState<WorkspaceError>();
  const [pending, setPending] = useState(() => readRevisionDraft(storageKey));
  const [canAbandon, setCanAbandon] = useState(false), [confirmClose, setConfirmClose] = useState(false), [discardReceipt, setDiscardReceipt] = useState(false);
  const [picker, setPicker] = useState(false);
  const [fileBusy, setFileBusy] = useState<number>();
  const controller = useRef<AbortController | null>(null), fileController = useRef<AbortController | null>(null), confirmed = useRef(false);

  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => () => fileController.current?.abort(), [detailId]);

  const key = ['project', project, 'revisions'] as const, path = basePath(project);
  const entries = useQuery({ queryKey: [...key, 'list', page], queryFn: ({ signal }) => revisionsApi.list(project, limit, (page - 1) * limit, signal) });
  const detail = useQuery({ queryKey: [...key, 'detail', detailId], queryFn: ({ signal }) => revisionsApi.detail(project, detailId!, signal), enabled: Boolean(detailId) });
  const selection = useQuery({ queryKey: [...key, 'detail', selected], queryFn: ({ signal }) => revisionsApi.detail(project, selected!, signal), enabled: Boolean(selected) });
  const targetScope = targetProjectId ?? project;
  const canCompare = Boolean(detailId && target && !invalidTargetProject);
  const changes = useQuery({ queryKey: [...key, 'compare', detailId, targetScope, target], queryFn: ({ signal }) => revisionsApi.compare(project, detailId!, target!, targetProjectId, signal), enabled: canCompare });
  const comparisonTarget = useQuery({ queryKey: ['project', targetScope, 'revisions', 'detail', target], queryFn: ({ signal }) => revisionsApi.detail(targetScope, target!, signal), enabled: canCompare && (!targetProjectId || changes.isSuccess) });

  const update = (changes: Record<string, string | undefined>) => {
    const next = new URLSearchParams(url);
    for (const [name, value] of Object.entries(changes)) if (value) next.set(name, value); else next.delete(name);
    setUrl(next);
  };
  const compareWith = (afterId: string, nextProject?: number) => {
    if (!selected || selected === afterId || selection.isError) return;
    const search = new URLSearchParams(url);
    search.set('compare', afterId);
    if (nextProject !== undefined) search.set('targetProject', String(nextProject));
    else search.delete('targetProject');
    setPicker(false);
    void navigate({ pathname: `${path}/${selected}`, search: search.toString() });
  };

  const closeEditor = () => { setEditing(false); setDirty(false); setError(undefined); };
  const save = useMutation({
    mutationFn: ({ input, signal }: { input: CreateRevisionInput; signal: AbortSignal }) => revisionsApi.create(project, input, signal),
    onSuccess: async (receipt, payload) => {
      if (payload.signal.aborted || receipt.projectId !== project) return;
      removeRevisionDraft(storageKey);
      setPending(undefined); setCanAbandon(false); closeEditor();
      cache.setQueryData([...key, 'detail', receipt.id], receipt);
      void cache.invalidateQueries({ queryKey: [...key, 'list'] });
      confirmed.current = true;
      try { await navigate(`${path}/${receipt.id}`); } finally { confirmed.current = false; }
      if (!payload.signal.aborted) void message.success(`Выпуск №${receipt.number} сохранён`);
    },
    onError: (reason, payload) => {
      if (payload.signal.aborted) return;
      const status = (reason as { response?: { status?: number } }).response?.status;
      const details = workspaceError(reason);
      if (status && [400, 403, 404, 409, 413, 422].includes(status)) {
        if (editing && details.code !== 'REVISION_REQUEST_CONFLICT') { removeRevisionDraft(storageKey); setPending(undefined); }
        else setCanAbandon(true);
      }
      setError(details);
    },
    onSettled: (_data, _error, payload) => {
      if (controller.current?.signal === payload.signal) controller.current = null;
    },
  });
  const submit = (input: CreateRevisionInput) => {
    if (controller.current) return;
    try { saveRevisionDraft(storageKey, input); }
    catch { setError({ message: 'Не удалось запомнить запрос в этой вкладке. Выпуск не отправлен.' }); return; }
    setPending(input); setError(undefined); setCanAbandon(false);
    const next = new AbortController(); controller.current = next;
    save.mutate({ input, signal: next.signal });
  };
  const retry = () => { if (pending) submit(pending); };
  const blockersActive = editing && dirty && !pending;
  useBeforeUnload(event => {
    if (blockersActive) { event.preventDefault(); event.returnValue = ''; }
  });
  const blocker = useBlocker(({ currentLocation, nextLocation }) => !confirmed.current &&
    (blockersActive || save.isPending) &&
    (currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search));

  const download = async (entry: RevisionFileDto) => {
    if (!detailId || fileController.current) return;
    const next = new AbortController(); fileController.current = next; setFileBusy(entry.id);
    try {
      const blob = await revisionsApi.download(project, detailId, entry.id, next.signal);
      if (!next.signal.aborted) saveDownload(blob, entry.filename);
    } catch (reason) {
      if (!next.signal.aborted) void message.error(workspaceError(reason).message);
    } finally {
      if (fileController.current === next) { fileController.current = null; setFileBusy(undefined); }
    }
  };

  return <div className="page revisions-page">
    <header className="revision-page-title"><div className="page-title"><Typography.Title level={3}>Выпуски</Typography.Title>
      <Typography.Text type="secondary">Зафиксированные состояния проекта и выданные версии документов.</Typography.Text></div>
      <Button type="primary" icon={<PlusOutlined aria-hidden />} disabled={readonly || Boolean(pending)} onClick={() => { setError(undefined); setEditing(true); }}>Создать выпуск</Button>
    </header>
    {archived && <Alert showIcon type="info" message="Проект в архиве. Выпуски доступны для чтения." />}
    {pending && !editing && <Alert showIcon type="warning" message={`Сохранение не подтверждено: ${pending.name}`}
      description={error?.message ?? 'Проверьте результат. Будет отправлен тот же запрос.'}
      action={<Space wrap><Button loading={save.isPending} onClick={retry}>Проверить сохранение</Button>{canAbandon && <Button onClick={() => setDiscardReceipt(true)}>Закрыть запрос</Button>}</Space>} />}
    {(rawId && !detailId || (url.has('compare') || rawTargetProject !== null) && !canCompare) && <Alert showIcon type="error" message="Некорректная ссылка на выпуск или сравнение"
      action={<Link to={path}>К списку</Link>} />}

    {canCompare && (changes.isError ? <QueryError error={changes.error} retry={changes.refetch} /> : comparisonTarget.isError ? <QueryError error={comparisonTarget.error} retry={comparisonTarget.refetch} />
      : changes.isPending || comparisonTarget.isPending || detail.isPending ? <Loading />
      : detail.data && <RevisionCompare key={`${detailId}:${targetScope}:${target}`} comparison={changes.data} base={detail.data} target={comparisonTarget.data}
        baseCode={targetProjectId ? currentProject?.code : undefined} targetCode={targetProjectId ? projects.find(item => item.id === targetProjectId)?.code ?? `Проект ${targetProjectId}` : undefined}
        onClose={() => update({ compare: undefined, targetProject: undefined })} />)}

    {detailId && (detail.isError ? <QueryError error={detail.error} retry={detail.refetch} /> : detail.isPending ? <Loading /> : <Card className="revision-section"
      title={<Typography.Title level={4}>№{detail.data.number} · {detail.data.name}</Typography.Title>} extra={<Link to={path}>Закрыть выпуск</Link>}>
      <div className="revision-meta">{date(detail.data.createdAt)} · {detail.data.author.name}</div>
      {detail.data.comment && <Typography.Paragraph className="revision-comment">{detail.data.comment}</Typography.Paragraph>}
      <details className="revision-checksum"><summary>Контрольная сумма выпуска</summary><code>{detail.data.snapshotSha256}</code></details>
      <Space wrap>
        <ReleasePackageAction key={detail.data.id} revision={detail.data} />
        <RevisionEngineeringExchange key={detail.data.id + ':exchange'} project={project} revisionId={detail.data.id} />
      </Space>
      <Typography.Title level={5}>Документы выпуска ({detail.data.fileCount})</Typography.Title>
      {detail.data.files.length === 0 ? <Typography.Text type="secondary">В этот выпуск файлы не включены.</Typography.Text>
        : <ul className="revision-files">{detail.data.files.map(file => <li key={file.id}>
          <div className="revision-wrap"><strong>{file.documentName}</strong><div className="revision-meta">Версия {file.versionNumber} · {file.filename} · {size(file.fileSize)}</div>
            <details className="revision-checksum"><summary>Контрольная сумма файла</summary><code>{file.sha256}</code></details></div>
          <Button size="small" icon={<DownloadOutlined aria-hidden />} aria-label={`Скачать ${file.filename}`} loading={fileBusy === file.id} disabled={fileBusy !== undefined} onClick={() => { void download(file); }}>Скачать</Button>
        </li>)}</ul>}
    </Card>)}

    <Card className="revision-section" title="Реестр выпусков">
      {selected && <Alert showIcon type="info" message={selection.data ? `Исходный выпуск: №${selection.data.number} · ${selection.data.name}` : 'Выбран исходный выпуск'}
        description={<>{selection.isError ? 'Исходный выпуск недоступен. Сбросьте выбор и выберите другой.' : 'Выберите второй выпуск в реестре.'}
          <div className="revision-selection-actions"><Button disabled={selection.isError} onClick={() => setPicker(true)}>Выбрать выпуск в другом проекте</Button>
            <Button onClick={() => update({ base: undefined, compare: undefined, targetProject: undefined })}>Сбросить</Button></div></>} />}
      {entries.isError ? <QueryError error={entries.error} retry={entries.refetch} /> : entries.isPending ? <Loading /> : entries.data.total === 0 ? <NoData description="В этом проекте ещё нет выпусков" /> : <>
        <Registry items={entries.data.items} active={detailId} project={project} url={url} selected={selected}
          onUse={id => update({ base: selected === id ? undefined : id, compare: undefined, targetProject: undefined })} onCompare={compareWith} />
        <Pagination current={page} pageSize={limit} total={entries.data.total} showSizeChanger={false} hideOnSinglePage onChange={next => update({ page: next > 1 ? String(next) : undefined })} />
      </>}
    </Card>

    {picker && selected && <RelatedReleasePicker project={project} onChoose={(next, id) => compareWith(id, next)} onClose={() => setPicker(false)} />}
    {editing && <RevisionCreateForm project={project} locked={Boolean(pending)} busy={save.isPending} error={error}
      onChange={() => setDirty(true)} onSave={submit} onRetry={retry}
      onCancel={() => { if (blockersActive) setConfirmClose(true); else closeEditor(); }} />}
    <Modal open={confirmClose || blocker.state === 'blocked'} title={save.isPending ? 'Выпуск ещё сохраняется' : 'Отменить изменения?'}
      okText={save.isPending ? 'Уйти со страницы' : 'Отменить изменения'} cancelText="Остаться"
      onCancel={() => { setConfirmClose(false); if (blocker.state === 'blocked') blocker.reset(); }}
      onOk={() => { setConfirmClose(false); closeEditor(); if (blocker.state === 'blocked') blocker.proceed(); }}>
      {save.isPending ? 'Запрос сохранён в этой вкладке. Вы сможете проверить результат.' : 'Несохранённые данные выпуска будут потеряны.'}
    </Modal>
    <Modal open={discardReceipt} title="Закрыть запрос?" okText="Закрыть запрос" cancelText="Остаться"
      onCancel={() => setDiscardReceipt(false)} onOk={() => { removeRevisionDraft(storageKey); setPending(undefined); setError(undefined); setCanAbandon(false); setDiscardReceipt(false); }}>
      Проверьте реестр выпусков перед созданием нового.
    </Modal>
  </div>;
}
