import { useEffect, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Alert, Button, Input, Modal, Pagination } from 'antd';
import type { EstimatePricePreview } from '../../../../server/src/contracts/estimateVariants';
import type { EstimatePrice } from '../../../../server/src/contracts/projectEstimate';
import { workspaceError } from '../../workspace/api';
import { estimateApi } from './api';
import { priceText, vatText } from './EstimateResults';

function Price({ price }: { price: EstimatePrice | null }) {
  if (!price) return <div className="bom-missing">Цена неизвестна</div>;
  return <div><strong>{priceText(String(price.unitMinor), price.currency)}</strong>
    <div className="bom-muted">{vatText[price.vat]} · {price.date} · {price.source}</div>
    {price.conditions && <div className="bom-muted">{price.conditions}</div>}</div>;
}

export function EstimatePrices({ project, variant, onApply, onClose }: {
  project: number; variant: string; onApply: (csv: string, token: string) => void; onClose: () => void;
}) {
  const [csv, setCsv] = useState<string>(), [reading, setReading] = useState(false);
  const [review, setReview] = useState<EstimatePricePreview>(), [error, setError] = useState<string>();
  const [page, setPage] = useState(1);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const read = async (file?: File) => {
    setError(undefined); setReview(undefined); setCsv(undefined); setPage(1);
    if (!file) return;
    if (file.size > 512 * 1024 || !file.size) { setError('Нужен непустой CSV размером до 512 КиБ.'); return; }
    setReading(true);
    try { setCsv(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer())); }
    catch { setError('Не удалось прочитать CSV в кодировке UTF-8.'); }
    finally { setReading(false); }
  };
  const check = useMutation({
    mutationFn: ({ text, signal }: { text: string; signal: AbortSignal }) => estimateApi.previewPrices(project, variant, text, signal),
    onSuccess: (result, { signal }) => { if (!signal.aborted) setReview(result); },
    onError: (reason, { signal }) => { if (!signal.aborted) setError(workspaceError(reason).message); },
    onSettled: (_result, _error, { signal }) => { if (controller.current?.signal === signal) controller.current = null; },
  });
  const preview = () => {
    if (!csv || controller.current) return;
    setError(undefined); setReview(undefined); setPage(1);
    const next = new AbortController();
    controller.current = next;
    check.mutate({ text: csv, signal: next.signal });
  };
  const size = 10;
  return <Modal open width={820} title="Импорт цен из CSV" onCancel={onClose}
    footer={<div className="estimate-actions estimate-modal-footer">
      <Button onClick={onClose}>Отмена</Button>
      <Button disabled={!csv || reading} loading={check.isPending} onClick={preview}>Проверить CSV</Button>
      <Button type="primary" disabled={!csv || !review?.valid || !review.previewToken || review.variantId !== variant || check.isPending}
        onClick={() => { if (csv && review?.valid && review.previewToken) onApply(csv, review.previewToken); }}>Применить цены</Button>
    </div>}>
    <div className="estimate-section">
      <label className="estimate-field"><span>Файл CSV</span>
        <Input type="file" accept=".csv,text/csv" disabled={reading || check.isPending} onChange={event => { void read(event.target.files?.[0]); }} />
      </label>
      <div className="bom-muted">Возьмите ключи изделий из XLSX спецификации. Кодировка UTF-8, разделитель «;».</div>
      <code className="estimate-csv-columns">key;unitMinor;currency;vat;date;source;conditions</code>
      {error && <Alert showIcon type="error" message={error} />}
      {review && <>
        <Alert showIcon type={review.valid ? 'success' : 'warning'}
          message={review.valid ? `Проверено строк: ${review.items.length}` : 'Исправьте ошибки в CSV и проверьте файл повторно'} />
        <ul className="estimate-results" aria-label="Предпросмотр цен">
          {review.items.slice((page - 1) * size, page * size).map(row => <li key={row.row}>
            <strong>Строка {row.row}{row.name && ` · ${row.name}`}{row.execution && ` · ${row.execution}`}</strong>
            {row.issue ? <div className="estimate-invalid">{row.issue.message}</div> : <div className="estimate-sides">
              <div><div className="bom-muted">Прежняя цена</div><Price price={row.before} /></div>
              <div><div className="bom-muted">Новая цена</div><Price price={row.price} /></div>
            </div>}
          </li>)}
        </ul>
        <Pagination current={page} total={review.items.length} pageSize={size} hideOnSinglePage showSizeChanger={false} onChange={setPage} />
      </>}
    </div>
  </Modal>;
}
