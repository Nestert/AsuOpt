import { useState } from 'react';
import { Alert, Button, Input, Space, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { Loading, QueryError } from '../../workspace/QueryState';
import { projectKey } from '../../workspace/api';
import { documentsApi } from './api';
import { pdfUnavailable } from './PdfGraphics';
import type { PdfViewerTarget } from './PdfViewer';

const batchSize = 25;

export default function PdfTextSearch({ project, target, onPage }: {
  project: number; target: PdfViewerTarget; onPage: (page: number) => void;
}) {
  const [value, setValue] = useState('');
  const [params, setParams] = useState({ q: '', first: 1 });
  const search = useQuery({
    queryKey: [...projectKey(project), 'pdf-text-search', target.documentId, target.versionId, params],
    queryFn: ({ signal }) => documentsApi.searchPdf(project, target.documentId, target.versionId, params, signal),
    enabled: Boolean(params.q),
  });
  const result = search.data;
  return <section className="pdf-inspection" aria-label="Поиск по тексту PDF">
    <Input.Search type="search" aria-label="Текст для поиска в PDF" placeholder="Обозначение, число или фраза"
      enterButton="Найти" maxLength={120} value={value} onChange={event => {
        setValue(event.target.value);
        if (!event.target.value) setParams({ q: '', first: 1 });
      }}
      onSearch={q => setParams({ q: q.trim(), first: 1 })} />
    {search.isFetching && <Loading />}
    {search.isError && <QueryError error={search.error} retry={search.refetch} />}
    {result?.status === 'unavailable' && <Alert type="warning" showIcon message={pdfUnavailable[result.reason]} />}
    {result && result.status !== 'unavailable' && <>
      <Typography.Text type="secondary">Страницы {result.firstPage}–{Math.min(result.pageCount, result.firstPage + batchSize - 1)} из {result.pageCount}</Typography.Text>
      {result.status === 'partial' && <Alert showIcon type="warning"
        message={`Страницы с неполным текстом: ${result.unreadablePages.join(', ')}. OCR не выполнялся.`} />}
      {result.hits.length ? <ul className="pdf-search-hits">
        {result.hits.map(hit => <li key={hit.page}>
          <Button type="link" onClick={() => onPage(hit.page)}>Страница {hit.page}</Button>
          <Typography.Text>{hit.snippet}</Typography.Text>
          {hit.occurrences > 1 && <Typography.Text type="secondary">Совпадений на странице {hit.occurrences}</Typography.Text>}
        </li>)}
      </ul> : <Typography.Text>В извлечённом тексте этого диапазона совпадений нет.</Typography.Text>}
      <Space wrap>
        <Button disabled={result.firstPage <= 1 || search.isFetching}
          onClick={() => setParams({ ...params, first: Math.max(1, result.firstPage - batchSize) })}>Предыдущие страницы</Button>
        <Button disabled={result.nextPage === null || search.isFetching}
          onClick={() => { if (result.nextPage !== null) setParams({ ...params, first: result.nextPage }); }}>Следующие страницы</Button>
      </Space>
    </>}
  </section>;
}
