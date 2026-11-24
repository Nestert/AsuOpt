import { useEffect, useState, type ReactNode } from 'react';
import { Alert, Button, Checkbox, Radio, Select, Space, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import type { PdfGraphicsLayer, PdfGraphicsPageResult } from '../../../../server/src/contracts/pdfInspection';
import { Loading, QueryError } from '../../workspace/QueryState';
import { projectKey } from '../../workspace/api';
import { documentsApi, type ComparisonDto } from './api';
import type { PdfViewerTarget } from './PdfViewer';

const batchSize = 4;
const pageLabels: Record<PdfGraphicsPageResult['status'], string> = {
  unchanged: 'Без видимых отличий', changed: 'Есть графические отличия', geometry: 'Размер страницы изменился',
  added: 'Страница добавлена', removed: 'Страница удалена', unavailable: 'Сравнение страницы недоступно',
};
const layerLabels: Record<PdfGraphicsLayer, string> = {
  base: 'Базовая версия', target: 'Новая версия', overlay: 'Наложение',
};
export const pdfUnavailable = {
  invalid_pdf: 'Не удалось прочитать PDF',
  empty_pdf: 'В PDF нет страниц',
  protected_pdf: 'PDF защищён паролем',
};

type GraphicsProps = {
  project: number;
  report: ComparisonDto;
  onOpen: (target: PdfViewerTarget, trigger: HTMLElement) => void;
};

export function PdfPageImage({ image, label, actualSize, children }: {
  image: Blob; label: string; actualSize?: boolean; children?: ReactNode;
}) {
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    const url = URL.createObjectURL(image);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [image]);
  if (!src) return <Loading />;
  return <div className="pdf-graphic-scroll">
    <div className={actualSize ? 'pdf-graphic-image actual-size' : 'pdf-graphic-image'}>
      <img src={src} alt={label} />
      {children}
    </div>
  </div>;
}

function GraphicsImage({ project, report, page, layer, actualSize }: Omit<GraphicsProps, 'onOpen'> & {
  page: PdfGraphicsPageResult; layer: PdfGraphicsLayer; actualSize: boolean;
}) {
  const query = useQuery({
    queryKey: [...projectKey(project), 'pdf-graphics-image', report.documentId, report.id, page.page, layer],
    queryFn: ({ signal }) => documentsApi.graphicsImage(project, report.documentId, report.id, page.page, layer, signal),
  });
  if (query.isError) return <QueryError error={query.error} retry={query.refetch} />;
  if (!query.data) return <Loading />;
  return <PdfPageImage image={query.data} label={`Графика страницы ${page.page} · ${layerLabels[layer]}`} actualSize={actualSize}>
    {layer === 'overlay' && page.regions.map(region =>
      <span aria-hidden key={`${region.x},${region.y}`} className="pdf-change-region"
        style={{ left: `${region.x * 100}%`, top: `${region.y * 100}%`, width: `${region.width * 100}%`, height: `${region.height * 100}%` }} />)}
  </PdfPageImage>;
}

export default function PdfGraphics({ project, report, onOpen }: GraphicsProps) {
  const [first, setFirst] = useState(1);
  const [selected, setSelected] = useState(1);
  const [layer, setLayer] = useState<PdfGraphicsLayer>('overlay');
  const [actualSize, setActualSize] = useState(false);
  const params = { first, limit: batchSize };
  const query = useQuery({
    queryKey: [...projectKey(project), 'pdf-graphics', report.documentId, report.id, params],
    queryFn: ({ signal }) => documentsApi.graphics(project, report.documentId, report.id, params, signal),
  });
  if (query.isError) return <QueryError error={query.error} retry={query.refetch} />;
  if (!query.data) return <Loading />;
  if (query.data.status === 'unavailable') return <Alert type="warning" showIcon message={pdfUnavailable[query.data.reason]} />;
  const { pages, pageCount, nextPage } = query.data;
  const page = pages.find(item => item.page === selected) ?? pages[0];
  const allowed: PdfGraphicsLayer[] = [];
  if (page?.status === 'changed' || page?.status === 'unchanged') allowed.push('overlay');
  if (page?.baseSize) allowed.push('base');
  if (page?.targetSize) allowed.push('target');
  const active = allowed.includes(layer) ? layer : allowed[0];
  const switchRange = (start: number) => { setFirst(start); setSelected(start); };
  return <div className="pdf-inspection">
    <Space wrap className="pdf-toolbar">
      <Button disabled={first === 1} onClick={() => switchRange(Math.max(1, first - batchSize))}>Назад</Button>
      <Select aria-label="Графическая страница" value={page?.page} style={{ minWidth: 130 }}
        onChange={setSelected} options={pages.map(item => ({ value: item.page, label: `Страница ${item.page}` }))} />
      <Button disabled={nextPage === null} onClick={() => { if (nextPage !== null) switchRange(nextPage); }}>Дальше</Button>
      <Typography.Text type="secondary">{pages.length > 0 ? `${first}–${pages.at(-1)?.page} из ${pageCount}` : `Страниц ${pageCount}`}</Typography.Text>
    </Space>
    {page && <>
      <Space direction="vertical" size={4}>
        <Typography.Text strong>{pageLabels[page.status]}</Typography.Text>
        {page.status === 'changed' && <Typography.Text>{(page.changedPixels ?? 0).toLocaleString('ru-RU')} пикселей · областей {page.regionCount}</Typography.Text>}
        {page.status === 'geometry' && page.baseSize && page.targetSize &&
          <Typography.Text>Базовая {page.baseSize.width} × {page.baseSize.height} pt · новая {page.targetSize.width} × {page.targetSize.height} pt</Typography.Text>}
      </Space>
      <Radio.Group aria-label="Слой графического сравнения" className="pdf-layer-picker" value={active} onChange={event => setLayer(event.target.value)}
        options={allowed.map(value => ({ value, label: layerLabels[value] }))} />
      {active === 'overlay' && page.status === 'changed' && <div className="pdf-overlay-key">
        <span className="pdf-removed">Удалено</span><span className="pdf-added">Добавлено</span><span className="pdf-modified">Изменено</span>
      </div>}
      {active && <>
        <Checkbox checked={actualSize} onChange={event => setActualSize(event.target.checked)}>Масштаб растра 100 %</Checkbox>
        <GraphicsImage key={`${page.page}:${active}`} project={project} report={report} page={page} layer={active} actualSize={actualSize} />
      </>}
      <Space wrap>
        {page.baseSize && report.baseVersion && <Button onClick={event => onOpen({ documentId: report.documentId, versionId: report.baseVersion!.id, filename: report.baseVersion!.filename, page: page.page }, event.currentTarget)}>Открыть базовую версию на странице {page.page}</Button>}
        {page.targetSize && report.targetVersion && <Button onClick={event => onOpen({ documentId: report.documentId, versionId: report.targetVersion!.id, filename: report.targetVersion!.filename, page: page.page }, event.currentTarget)}>Открыть новую версию на странице {page.page}</Button>}
      </Space>
      <Typography.Text type="secondary">Сопоставляются страницы с одинаковым номером. Видимые отличия зависят от масштаба растра.</Typography.Text>
    </>}
  </div>;
}
