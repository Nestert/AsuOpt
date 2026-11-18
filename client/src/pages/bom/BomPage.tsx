import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Input, Pagination, Select, Typography } from 'antd';
import { DownloadOutlined } from '@ant-design/icons';
import { bomKindLabels, bomKinds, bomUnitLabels, type BomKind, type BomLine } from '../../../../server/src/contracts/bom';
import { useProject } from '../../contexts/ProjectContext';
import { Loading, NoData, QueryError } from '../../workspace/QueryState';
import { workspaceError } from '../../workspace/api';
import { saveDownload } from '../documents/api';
import { bomApi, type BomScope } from './api';
import EstimateWorkspace from './EstimateWorkspace';
import './bom.css';

const number = new Intl.NumberFormat('ru-RU', { maximumSignificantDigits: 16 });
const limit = 25;
const quantity = (value: number, line: BomLine) => `${number.format(value)} ${bomUnitLabels[line.unit]}`;
const fragment = (line: BomLine) => `bom-sources-${line.key}`;
const kinds = bomKinds.map(kind => ({ value: kind, label: bomKindLabels[kind] }));

function Sources({ line }: { line: BomLine }) {
  const [limit, setLimit] = useState(20);
  return <div id={fragment(line)} className="bom-sources">
    <ul aria-label="Исходные позиции этой строки">
      {line.sources.slice(0, limit).map(source => <li key={source.id}><strong>{source.designation}</strong>
        <span>{source.quantity === null ? 'Количество неизвестно' : quantity(source.quantity, line)}
          {source.quantityBasis && <> · {source.quantityBasis}</>}</span></li>)}
    </ul>
    {line.sources.length > limit && <Button size="small" onClick={() => setLimit(value => value + 20)}>Показать ещё позиции</Button>}
  </div>;
}

function ScheduleLine({ line, expanded, toggle }: { line: BomLine; expanded: boolean; toggle: () => void }) {
  return <li className={`bom-line${expanded ? ' bom-line-open' : ''}`}>
    <div className="bom-line-grid">
      <div className="bom-item">
        <span className="bom-kind">{bomKindLabels[line.kind]}</span>
        <strong>{line.name}</strong>
        {!line.identified && <span className="bom-muted">Изделие не идентифицировано</span>}
      </div>
      <div className="bom-catalog">
        {line.article ? <code>{line.article}</code> : <span>Артикул не указан</span>}
        {(line.manufacturer || line.model) && <span>{[line.manufacturer, line.model].filter(Boolean).join(' · ')}</span>}
      </div>
      <div className="bom-execution">{line.execution ?? 'Не указано'}</div>
      <div className="bom-count">
        {line.quantity !== null ? <strong>{quantity(line.quantity, line)}</strong> : <>
          <strong className="bom-missing">{line.unit === 'm' ? 'Длина неизвестна' : 'Количество неизвестно'}</strong>
          {line.knownQuantity !== null && <span>Известно: {quantity(line.knownQuantity, line)}</span>}
          <span>Без количества: {line.incompleteSources}</span>
        </>}
      </div>
      <Button className="bom-source-button" type="default" size="small" aria-label={`Исходные позиции: ${line.name}${line.article ? ' ' + line.article : ''}`}
        aria-expanded={expanded} aria-controls={expanded ? fragment(line) : undefined} onClick={toggle}>
        Позиции ({line.sources.length})
      </Button>
    </div>
    {expanded && <Sources line={line} />}
  </li>;
}

export default function BomPage() {
  const { currentProjectId, currentProject } = useProject();
  const [search, setSearch] = useSearchParams();
  const estimate = search.get('view') === 'estimate';
  const archived = currentProject?.status === 'archived', readonly = archived || currentProject?.role === 'reader';
  const changeView = (showEstimate: boolean) => {
    if (showEstimate === estimate) return;
    const next = new URLSearchParams(search);
    if (showEstimate) next.set('view', 'estimate');
    else next.delete('view');
    setSearch(next);
  };
  return <main className="page bom-page">
    <header className="bom-title page-title">
      <div>
        <Typography.Title level={3}>Спецификация и смета</Typography.Title>
        <p>{estimate ? 'Варианты закупки и расчёт стоимости по текущей спецификации.' : 'Изделия и материалы по текущим данным проекта.'}</p>
      </div>
      <nav className="estimate-actions" aria-label="Разделы спецификации">
        <Button type={estimate ? 'default' : 'primary'} aria-pressed={!estimate} onClick={() => changeView(false)}>Спецификация</Button>
        <Button type={estimate ? 'primary' : 'default'} aria-pressed={estimate} onClick={() => changeView(true)}>Смета</Button>
      </nav>
    </header>
    {archived && <Alert showIcon type="info" message="Проект в архиве. Доступны просмотр и выгрузка." />}
    {estimate ? <EstimateWorkspace project={currentProjectId!} archived={readonly} /> : <Schedule project={currentProjectId!} />}
  </main>;
}

function Schedule({ project }: { project: number }) {
  const [search, setSearch] = useSearchParams();
  const q = (search.get('q') ?? '').trim().slice(0, 255);
  const rawKind = search.get('kind'), kind = bomKinds.find(value => value === rawKind);
  const rawPage = Number(search.get('page'));
  const page = Number.isSafeInteger(rawPage) && rawPage > 0 && rawPage <= 1_000_000 ? rawPage : 1;
  const scope: BomScope = { ...(q ? { q } : {}), ...(kind ? { kind } : {}) };
  const [expanded, setExpanded] = useState<{ scope: string; key: string }>();
  const [downloading, setDownloading] = useState(false), [error, setError] = useState<string>();
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const id = JSON.stringify([project, q, kind, page]);
  const query = useQuery({ queryKey: ['project', project, 'bom', 'list', q, kind, page],
    queryFn: ({ signal }) => bomApi.list(project, { ...scope, limit, offset: (page - 1) * limit }, signal), enabled: rawKind === null || Boolean(kind) });
  const update = (nextQ: string, nextKind?: BomKind, nextPage = 1) => {
    if (nextQ) setExpanded(undefined);
    setError(undefined);
    const params = new URLSearchParams(search);
    if (nextQ) params.set('q', nextQ); else params.delete('q');
    if (nextKind) params.set('kind', nextKind); else params.delete('kind');
    if (nextPage > 1) params.set('page', String(nextPage)); else params.delete('page');
    setSearch(params);
  };
  const download = async () => {
    if (controller.current) return;
    const next = new AbortController();
    controller.current = next; setDownloading(true); setError(undefined);
    try {
      const file = await bomApi.download(project, scope, next.signal);
      if (!next.signal.aborted) saveDownload(file.blob, file.filename);
    } catch (reason) {
      if (!next.signal.aborted) setError(workspaceError(reason).message);
    } finally {
      if (!next.signal.aborted) { controller.current = null; setDownloading(false); }
    }
  };
  return <>
    <div className="estimate-actions">
      <Button icon={<DownloadOutlined aria-hidden />} disabled={query.isPending || query.isError || !query.data?.total}
        loading={downloading} onClick={() => { void download(); }}>Скачать спецификацию XLSX</Button>
    </div>
    {error && <Alert showIcon type="error" message={error} />}
    <div className="bom-panel">
      <div className="bom-filters">
        <Input.Search key={q} defaultValue={q} aria-label="Поиск по спецификации" type="search" placeholder="Артикул, исполнение или позиция"
          enterButton="Найти" maxLength={255} allowClear onSearch={value => update(value.trim(), kind)} />
        <Select<BomKind> aria-label="Вид изделия" placeholder="Все виды" allowClear value={kind}
          options={kinds} onChange={value => update(q, value)} />
        <span className="bom-muted" aria-live="polite">{query.data ? `Строк: ${query.data.total}` : null}</span>
      </div>
      {rawKind !== null && !kind ? <Alert showIcon type="error" message="Неизвестный вид изделия"
        action={<Button size="small" onClick={() => update(q)}>Сбросить</Button>} />
        : query.isError ? <QueryError error={query.error} retry={query.refetch} /> : query.isPending ? <Loading />
        : query.data.items.length === 0 ? <NoData description={q || kind ? 'По этим фильтрам ничего не найдено' : 'Спецификация пока пуста'} /> : <>
          <div className="bom-columns bom-line-grid" aria-hidden="true">
            <span>Изделие</span><span>Артикул / модель</span><span>Исполнение</span><span>Количество</span><span>Состав</span>
          </div>
          <ul className="bom-schedule" aria-label="Строки спецификации">
            {query.data.items.map(line => <ScheduleLine key={line.key} line={line} expanded={expanded?.key === line.key && expanded.scope === id}
              toggle={() => setExpanded(previous => previous?.scope === id && previous.key === line.key ? undefined : { scope: id, key: line.key })} />)}
          </ul>
        </>}
      {query.data && <Pagination current={page} total={query.data.total} pageSize={limit} showSizeChanger={false}
        hideOnSinglePage={page === 1} onChange={next => update(q, kind, next)} />}
    </div>
    {query.data?.assumptions.length ? <details className="bom-assumptions"><summary>Предпосылки расчёта количества</summary>
      <ul>{query.data.assumptions.map(note => <li key={note}>{note}</li>)}</ul>
    </details> : null}
  </>;
}
