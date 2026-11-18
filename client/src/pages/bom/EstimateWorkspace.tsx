import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Pagination, Typography } from 'antd';
import { estimateVariantIdSchema, type EstimateVariantDto } from '../../../../server/src/contracts/estimateVariants';
import { projectEstimateSchema } from '../../../../server/src/contracts/projectEstimate';
import { useAuth } from '../../contexts/AuthContext';
import { Loading, NoData, QueryError } from '../../workspace/QueryState';
import { workspaceError, type WorkspaceError } from '../../workspace/api';
import { newRequestKey } from '../documents/api';
import { useIoGuard } from '../ioPlacement/useIoGuard';
import { EstimateEditor, type EstimateDraft } from './EstimateEditor';
import { EstimatePrices } from './EstimatePrices';
import { ComparePicker, EstimateCalculation, EstimateCompare } from './EstimateResults';
import { estimateApi } from './api';
import { readEstimateWrite, writeStorageKey, type EstimateWrite } from './estimateWrites';

const pageSize = 12;
const emptyDraft: EstimateDraft = { name: '', materials: [], excludedMaterials: [], extras: [], labor: [] };
const date = new Intl.DateTimeFormat('ru', { dateStyle: 'short', timeStyle: 'short' });
const variantsKey = (project: number) => ['project', project, 'bom', 'variants'] as const;

export default function EstimateWorkspace({ project, archived }: { project: number; archived: boolean }) {
  const { user } = useAuth();
  const key = writeStorageKey(project, user!.id);
  const [url, setUrl] = useSearchParams();
  const parsedId = estimateVariantIdSchema.safeParse(url.get('variant'));
  const id = parsedId.data;
  const comparison = estimateVariantIdSchema.safeParse(url.get('compare')).data;
  const target = id && comparison && comparison !== id ? comparison : undefined;
  const rawPage = Number(url.get('variantsPage'));
  const page = Number.isSafeInteger(rawPage) && rawPage > 0 && rawPage <= 1_000_000 ? rawPage : 1;
  const [editor, setEditor] = useState<{ scope?: string; version?: number; draft: EstimateDraft }>();
  const activeEditor = editor?.scope === id ? editor : undefined;
  if (editor && !activeEditor) setEditor(undefined);
  const [dialog, setDialog] = useState<{ scope: string; type: 'compare' | 'prices' }>();
  const [pending, setPending] = useState(() => readEstimateWrite(key));
  const [error, setError] = useState<WorkspaceError>();
  const [notice, setNotice] = useState<string>();
  const cache = useQueryClient();
  const guard = useIoGuard('сметы');
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  const list = useQuery({ queryKey: [...variantsKey(project), 'list', page],
    queryFn: ({ signal }) => estimateApi.list(project, pageSize, (page - 1) * pageSize, signal),
    enabled: !id });
  const detail = useQuery({ queryKey: [...variantsKey(project), 'detail', id],
    queryFn: ({ signal }) => estimateApi.detail(project, id!, signal),
    enabled: Boolean(id) });

  const targetUrl = (nextId?: string, listPage?: number) => {
    const next = new URLSearchParams(url);
    if (nextId) next.set('variant', nextId); else next.delete('variant');
    if (nextId !== id) next.delete('compare');
    if (listPage !== undefined) {
      if (listPage > 1) next.set('variantsPage', String(listPage));
      else next.delete('variantsPage');
    }
    return next;
  };
  const open = (nextId?: string, listPage?: number) => guard.leave(() => {
    setEditor(undefined); setError(undefined); setNotice(undefined); setUrl(targetUrl(nextId, listPage));
  });
  const compareWith = (other?: string) => {
    const next = targetUrl(id);
    if (other) next.set('compare', other); else next.delete('compare');
    guard.leave(() => { setDialog(undefined); setUrl(next); });
  };
  const edit = (variant?: EstimateVariantDto, copy = false) => {
    setError(undefined); setNotice(undefined);
    setEditor({ scope: id, version: copy ? undefined : variant?.version,
      draft: variant ? { ...variant.content, name: copy ? '' : variant.content.name } : emptyDraft });
  };
  const cancel = () => guard.leave(() => { setError(undefined); setEditor(undefined); });
  const clearReceipt = () => {
    try { sessionStorage.removeItem(key); } catch { /* storage can become unavailable */ }
    setPending(undefined);
  };
  const save = useMutation({
    mutationFn: ({ write, signal }: { write: EstimateWrite; signal: AbortSignal }) => {
      switch (write.action) {
        case 'create': return estimateApi.create(project, write.body, signal);
        case 'update': return estimateApi.update(project, write.id, write.body, signal);
        case 'prices': return estimateApi.applyPrices(project, write.id, write.body, signal);
      }
    },
    onSuccess: (result, { write, signal }) => {
      if (signal.aborted) return;
      clearReceipt(); setEditor(undefined); setDialog(undefined);
      setNotice(write.action === 'prices' ? 'Цены применены' : 'Вариант сохранён');
      cache.setQueryData<EstimateVariantDto>([...variantsKey(project), 'detail', result.id],
        current => current && current.version > result.version ? current : result);
      void cache.invalidateQueries({ queryKey: variantsKey(project) });
      guard.complete(() => setUrl(targetUrl(result.id), { replace: true }));
    },
    onError: (reason, { signal }) => {
      if (signal.aborted) return;
      const failure = workspaceError(reason);
      const status = (reason as { response?: { status?: number } }).response?.status;
      if (status && [400, 403, 404, 409, 413, 422].includes(status)) clearReceipt();
      if (failure.code === 'ESTIMATE_VARIANT_STALE') void detail.refetch();
      setError(failure);
      guard.end();
    },
    onSettled: (_result, _error, { signal }) => { if (controller.current?.signal === signal) controller.current = null; },
  });
  const send = (write: EstimateWrite) => {
    if (controller.current) return;
    setError(undefined); setNotice(undefined);
    try { sessionStorage.setItem(key, JSON.stringify(write)); }
    catch { setError({ message: 'Хранилище этой вкладки недоступно. Вариант не отправлен.' }); return; }
    setPending(write); guard.begin();
    const next = new AbortController();
    controller.current = next;
    save.mutate({ write, signal: next.signal });
  };
  const submit = (draft: EstimateDraft) => {
    if (pending || archived || !activeEditor || guard.busy) return;
    const result = projectEstimateSchema.safeParse(draft);
    if (!result.success) {
      const fields = new Map<string, string[]>();
      for (const issue of result.error.issues) {
        const field = issue.path.join('.');
        fields.set(field, [...(fields.get(field) ?? []), issue.message]);
      }
      setError({ message: 'Проверьте поля сметы', fieldErrors: Object.fromEntries(fields) });
      return;
    }
    const body = { content: result.data, requestKey: newRequestKey() };
    if (id && activeEditor.version !== undefined) send({ action: 'update', id, body: { ...body, expectedVersion: activeEditor.version } });
    else send({ action: 'create', body });
  };

  const stale = activeEditor?.version !== undefined && detail.data !== undefined && detail.data.version !== activeEditor.version;
  const disabled = archived || Boolean(pending) || guard.busy;
  return <>
    {pending && <Alert showIcon type="warning" message="Сохранение не подтверждено"
      description="Повтор отправит тот же запрос с тем же файлом или полями."
      action={<Button loading={guard.busy} onClick={() => send(pending)}>Повторить запрос</Button>} />}
    {error && <Alert showIcon type="error" message={error.message} description={error.requestId && `Запрос ${error.requestId}`} />}
    {notice && <Alert showIcon type="success" message={notice} />}
    {url.has('variant') && !id && <Alert showIcon type="error" message="Некорректная ссылка на смету" action={<Button onClick={() => open()}>К вариантам</Button>} />}
    {url.has('compare') && !target && <Alert showIcon type="error" message="Некорректная ссылка на сравнение"
      action={<Button onClick={() => compareWith()}>Сбросить</Button>} />}

    {activeEditor ? <EstimateEditor key={(activeEditor.scope ?? 'new') + ':' + (activeEditor.version ?? 'new')} project={project} draft={activeEditor.draft} error={error} disabled={disabled} saving={guard.busy} stale={stale}
      title={activeEditor.version ? `Редактирование версии ${activeEditor.version}` : 'Новый вариант'}
      onChange={draft => { setEditor({ ...activeEditor, draft }); guard.setDirty(true); setError(undefined); }}
      onCancel={cancel} onSubmit={submit}
      onReload={detail.data ? () => guard.leave(() => edit(detail.data)) : undefined} />
      : id ? detail.isError ? <QueryError error={detail.error} retry={detail.refetch} />
        : detail.isPending ? <Loading />
        : target ? <EstimateCompare key={id + ':' + target} project={project} base={detail.data} target={target} onClose={() => compareWith()} />
        : <>
        <section className="bom-panel estimate-section">
          <Button className="estimate-back" onClick={() => open()}>К вариантам</Button>
          <header className="estimate-header">
            <div><Typography.Title level={4}>{detail.data.name}</Typography.Title>
              <span className="bom-muted">Версия {detail.data.version} · {date.format(new Date(detail.data.updatedAt))}</span></div>
            <div className="estimate-actions">
              <Button type="primary" disabled={disabled} onClick={() => edit(detail.data)}>Редактировать</Button>
              <Button disabled={disabled} onClick={() => edit(detail.data, true)}>Вариант на основе</Button>
              <Button disabled={disabled} onClick={() => setDialog({ scope: id, type: 'prices' })}>Импортировать цены</Button>
              <Button onClick={() => setDialog({ scope: id, type: 'compare' })}>Выбрать для сравнения</Button>
            </div>
          </header>
          <dl className="estimate-counts">
            <div><dt>Строки с условиями</dt><dd>{detail.data.content.materials.length}</dd></div>
            <div><dt>Исключено</dt><dd>{detail.data.content.excludedMaterials.length}</dd></div>
            <div><dt>Дополнительные материалы</dt><dd>{detail.data.content.extras.length}</dd></div>
            <div><dt>Работы</dt><dd>{detail.data.content.labor.length}</dd></div>
          </dl>
          <EstimateCalculation key={id + ':' + detail.data.version} project={project} variant={detail.data} />
        </section>
        {dialog?.scope === id && dialog.type === 'compare' && <ComparePicker project={project} base={detail.data} onSelect={compareWith}
          onClose={() => setDialog(undefined)} />}
        {dialog?.scope === id && dialog.type === 'prices' && !disabled && <EstimatePrices project={project} variant={id}
          onClose={() => setDialog(undefined)} onApply={(csv, previewToken) => {
            send({ action: 'prices', id, body: { csv, previewToken, requestKey: newRequestKey() } });
            setDialog(undefined);
          }} />}
        </>
      : <section className="bom-panel estimate-section">
        <header className="estimate-header"><Typography.Title level={4}>Варианты сметы</Typography.Title>
          <Button type="primary" disabled={disabled} onClick={() => edit()}>Создать вариант</Button>
        </header>
        {list.isError ? <QueryError error={list.error} retry={list.refetch} /> : list.isPending ? <Loading /> :
          !list.data.items.length ? <NoData description="Вариантов пока нет" />
          : <ul className="estimate-variants" aria-label="Сохранённые варианты">
            {list.data.items.map(variant => <li key={variant.id}><div><strong>{variant.name}</strong>
              <span className="bom-muted">Версия {variant.version} · {date.format(new Date(variant.updatedAt))}</span></div>
              <Button onClick={() => open(variant.id)} aria-label={`Открыть вариант ${variant.name}`}>Открыть</Button></li>)}
          </ul>}
        {list.data && <Pagination current={page} total={list.data.total} pageSize={pageSize}
          showSizeChanger={false} hideOnSinglePage={page === 1} onChange={value => open(undefined, value)} />}
      </section>}
  </>;
}
