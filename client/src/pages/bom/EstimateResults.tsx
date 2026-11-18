import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Modal, Pagination, Typography } from 'antd';
import { DownloadOutlined } from '@ant-design/icons';
import type { EstimateVariantDto } from '../../../../server/src/contracts/estimateVariants';
import type { EstimateKind, EstimateLine, EstimatePrice, ProjectEstimateDto } from '../../../../server/src/contracts/projectEstimate';
import { Loading, NoData, QueryError } from '../../workspace/QueryState';
import { workspaceError } from '../../workspace/api';
import { saveDownload } from '../documents/api';
import { estimateApi } from './api';

export const vatText: Record<EstimatePrice['vat'], string> = { included: 'С НДС', excluded: 'Без НДС', unknown: 'НДС неизвестен' };
const group = new Intl.NumberFormat('ru-RU');
export const priceText = (amount: string, currency: string) => `${group.format(BigInt(amount))} мин. ед. ${currency}`;
const kindText: Record<EstimateKind, string> = {
  materials: 'Материалы', reserve: 'Запас', extra: 'Дополнительные материалы',
  assembly: 'Сборка', engineering: 'Проектирование', commissioning: 'Пусконаладка',
};
const changeText = { added: 'Добавлено', removed: 'Исключено', modified: 'Изменено' };
const resultSize = 20;

function ItemIdentity({ line }: { line: EstimateLine | null }) {
  if (!line) return null;
  return <><strong className="estimate-line-name">{line.name}</strong>
    {(line.article || line.execution) && <div className="bom-muted">{[line.article, line.execution].filter(Boolean).join(' · ')}</div>}</>;
}

function LineValues({ line }: { line: EstimateLine }) {
  return <>
    <div>Количество: <strong>{line.exactQuantity === null ? 'Количество неизвестно' : line.exactQuantity.replace('.', ',')}</strong></div>
    {line.reserveBasisPoints !== undefined && <div className="bom-muted">
      Запас {line.reserveBasisPoints / 100}%{line.reserveRoundWhole ? ', округлён вверх до целых' : ''}
    </div>}
    {line.price ? <>
      <div>Цена: {priceText(String(line.price.unitMinor), line.price.currency)}</div>
      <div className="bom-muted">{vatText[line.price.vat]} · {line.price.date} · {line.price.source}</div>
      {line.price.conditions && <div className="bom-muted">{line.price.conditions}</div>}
    </> : <div className="bom-missing">Цена неизвестна</div>}
    <strong className={line.amountMinor === null ? 'bom-missing' : undefined}>
      {line.amountMinor === null || !line.price ? 'Сумма неизвестна' : priceText(line.amountMinor, line.price.currency)}
    </strong>
  </>;
}

function EstimateSheet({ data }: { data: ProjectEstimateDto }) {
  const [page, setPage] = useState(1);
  return <div className="estimate-section">
    <Typography.Title level={5}>Расчёт стоимости</Typography.Title>
    {!data.complete && <Alert type="warning" showIcon message="Расчёт неполный" description="Есть строки с неизвестным количеством, ценой или НДС. Показаны суммы только по известным значениям." />}
    {data.subtotals.length ? <ul className="estimate-totals" aria-label="Известные суммы по валютам и НДС">
      {data.subtotals.map(row => <li key={row.currency + row.vat}><span>{row.currency} · {vatText[row.vat]}</span><strong>{priceText(row.knownAmountMinor, row.currency)}</strong></li>)}
    </ul> : <span className="bom-muted">Нет строк с известной суммой</span>}
    <ul className="estimate-results" aria-label="Расчёт по строкам">
      {data.lines.slice((page - 1) * resultSize, page * resultSize).map(line => <li key={line.kind + ':' + line.key}>
        <div><span className="bom-kind">{kindText[line.kind]}</span><ItemIdentity line={line} /></div>
        <div><LineValues line={line} /></div>
      </li>)}
    </ul>
    <Pagination current={page} total={data.lines.length} pageSize={resultSize} hideOnSinglePage showSizeChanger={false} onChange={setPage} />
    <details className="bom-assumptions"><summary>Предпосылки расчёта</summary><ul>{data.assumptions.map(note => <li key={note}>{note}</li>)}</ul></details>
  </div>;
}

export function EstimateCalculation({ project, variant }: { project: number; variant: EstimateVariantDto }) {
  const [visible, setVisible] = useState(false), [error, setError] = useState<string>(), [downloading, setDownloading] = useState(false);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const query = useQuery({ queryKey: ['project', project, 'bom', 'estimate', variant.id, variant.version],
    queryFn: ({ signal }) => estimateApi.calculate(project, variant.content, signal), enabled: visible, gcTime: 0 });
  const download = async () => {
    if (controller.current) return;
    const next = new AbortController();
    controller.current = next; setError(undefined); setDownloading(true);
    try {
      const file = await estimateApi.download(project, variant.content, next.signal);
      if (!next.signal.aborted) saveDownload(file.blob, file.filename);
    } catch (reason) {
      if (!next.signal.aborted) setError(workspaceError(reason).message);
    } finally {
      if (!next.signal.aborted) { controller.current = null; setDownloading(false); }
    }
  };
  return <div className="estimate-section estimate-block">
    <div className="estimate-actions">
      <Button loading={visible && query.isFetching} onClick={() => { if (visible) void query.refetch(); else setVisible(true); }}>
        {visible ? 'Пересчитать' : 'Рассчитать'}
      </Button>
      <Button icon={<DownloadOutlined aria-hidden />} loading={downloading} onClick={() => { void download(); }}>Скачать смету XLSX</Button>
    </div>
    {error && <Alert type="error" showIcon message={error} />}
    {visible && (query.isFetching ? <Loading /> : query.isError ? <QueryError error={query.error} retry={query.refetch} />
      : query.data && <EstimateSheet key={query.dataUpdatedAt} data={query.data} />)}
  </div>;
}

export function ComparePicker({ project, base, onSelect, onClose }: {
  project: number; base: EstimateVariantDto; onSelect: (id: string) => void; onClose: () => void;
}) {
  const [page, setPage] = useState(1), size = 12;
  const query = useQuery({ queryKey: ['project', project, 'bom', 'variants', 'list', page],
    queryFn: ({ signal }) => estimateApi.list(project, size, (page - 1) * size, signal) });
  const items = query.data?.items.filter(item => item.id !== base.id);
  return <Modal open title="Выбрать вариант для сравнения" onCancel={onClose} footer={<Button onClick={onClose}>Закрыть</Button>}>
    {query.isError ? <QueryError error={query.error} retry={query.refetch} /> : query.isPending ? <Loading />
      : !items?.length ? <NoData description="Других вариантов на этой странице нет" />
      : <ul className="estimate-variants" aria-label="Варианты для сравнения">
        {items.map(item => <li key={item.id}><div><strong>{item.name}</strong><span className="bom-muted">Версия {item.version}</span></div>
          <Button aria-label={`Сравнить с вариантом ${item.name}`} onClick={() => onSelect(item.id)}>Сравнить</Button></li>)}
      </ul>}
    {query.data && <Pagination current={page} total={query.data.total} pageSize={size} hideOnSinglePage showSizeChanger={false} onChange={setPage} />}
  </Modal>;
}

export function EstimateCompare({ project, base, target, onClose }: {
  project: number; base: EstimateVariantDto; target: string; onClose: () => void;
}) {
  const after = useQuery({ queryKey: ['project', project, 'bom', 'variants', 'detail', target],
    queryFn: ({ signal }) => estimateApi.detail(project, target, signal) });
  const query = useQuery({ queryKey: ['project', project, 'bom', 'compare', base.id, base.version, target, after.data?.version],
    queryFn: ({ signal }) => estimateApi.compare(project, base.content, after.data!.content, signal),
    enabled: after.isSuccess, gcTime: 0 });
  const [page, setPage] = useState(1);
  return <section className="bom-panel estimate-section">
    <header className="estimate-header"><Typography.Title level={4}>Сравнение вариантов</Typography.Title><Button onClick={onClose}>Закрыть сравнение</Button></header>
    {after.isError ? <QueryError error={after.error} retry={after.refetch} /> : query.isError ? <QueryError error={query.error} retry={query.refetch} />
      : after.isPending || query.isFetching || !query.data ? <Loading /> : <>
        <div className="estimate-sides">
          <div><span className="bom-muted">Исходный вариант · версия {base.version}</span><strong className="estimate-line-name">{base.name}</strong></div>
          <div><span className="bom-muted">Другой вариант · версия {after.data.version}</span><strong className="estimate-line-name">{after.data.name}</strong></div>
        </div>
        {!query.data.difference.totalsComparable && <Alert type="info" showIcon message="Общий итог недоступен для сравнения"
          description="Известные суммы сопоставляются по каждой валюте и признаку НДС." />}
        <ul className="estimate-results" aria-label="Изменения сумм">
          {query.data.difference.subtotals.map(row => <li key={row.currency + row.vat}>
            <strong>{row.currency} · {vatText[row.vat]}</strong>
            <div className="estimate-sides">
              <div>Было: {row.beforeMinor === null ? 'Нет суммы' : priceText(row.beforeMinor, row.currency)}</div>
              <div>Стало: {row.afterMinor === null ? 'Нет суммы' : priceText(row.afterMinor, row.currency)}</div>
            </div>
            <div>Разница по известным суммам: {row.knownDeltaMinor === null ? 'Не определена' : priceText(row.knownDeltaMinor, row.currency)}</div>
          </li>)}
        </ul>
        {query.data.difference.lines.length > 0 ? <ul className="estimate-results" aria-label="Изменения строк">
          {query.data.difference.lines.slice((page - 1) * resultSize, page * resultSize).map(row => <li key={row.kind + ':' + row.key}>
            <div><span className="bom-kind">{changeText[row.change]} · {kindText[row.kind]}</span><ItemIdentity line={row.after ?? row.before} /></div>
            <div className="estimate-sides">
              <div><div className="bom-muted">Было</div>{row.before ? <LineValues line={row.before} /> : 'Строка отсутствовала'}</div>
              <div><div className="bom-muted">Стало</div>{row.after ? <LineValues line={row.after} /> : 'Строка отсутствует'}</div>
            </div>
          </li>)}
        </ul> : <NoData description="Строки без изменений" />}
        <Pagination current={page} total={query.data.difference.lines.length} pageSize={resultSize} hideOnSinglePage showSizeChanger={false} onChange={setPage} />
      </>}
  </section>;
}
