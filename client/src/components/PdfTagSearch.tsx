import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Input, Space, Typography } from 'antd';
import { documentService } from '../services/api';

type Result = { pages: number[]; unreadablePages: number[] };
type Props = {
  documentId: number;
  versionId: number;
  preventNavigation: boolean;
  onPage: (page: number) => void;
};

export default function PdfTagSearch({ documentId, versionId, preventNavigation, onPage }: Props) {
  const request = useRef<AbortController | null>(null);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>();
  const [error, setError] = useState('');
  useEffect(() => () => request.current?.abort(), []);

  async function search(value: string) {
    const q = value.trim();
    if (!q || busy) return;
    const current = new AbortController();
    request.current?.abort();
    request.current = current;
    setBusy(true);
    setResult(undefined);
    setError('');
    try {
      const next = await documentService.searchPdfTag(documentId, versionId, q, current.signal);
      if (!current.signal.aborted) setResult(next);
    } catch (err) {
      if (!current.signal.aborted) {
        const detail = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
        setError(detail || 'Не удалось выполнить поиск в PDF.');
      }
    } finally {
      if (!current.signal.aborted) setBusy(false);
    }
  }

  return <section aria-label="Поиск по открытой ревизии PDF">
    <Space direction="vertical">
      <Input.Search type="search" aria-label="Обозначение в PDF" placeholder="Например, XT-012"
        maxLength={120} value={query} disabled={busy} onChange={(event) => {
          setQuery(event.target.value);
          setResult(undefined);
          setError('');
        }} enterButton="Найти" loading={busy} onSearch={search} />
      {error && <Alert type="error" message={error} />}
      {result && <div aria-live="polite">
        {result.pages.length ? <Space wrap>
          {result.pages.map((page) => <Button key={page} disabled={preventNavigation} onClick={() => onPage(page)}>
            Лист {page}
          </Button>)}
        </Space> : <Typography.Text>В текстовом слое обозначение не найдено.</Typography.Text>}
        {result.unreadablePages.length > 0 &&
          <Typography.Paragraph type="secondary">
            Без текстового слоя: {result.unreadablePages.join(', ')}. OCR не выполнялся.
          </Typography.Paragraph>}
      </div>}
    </Space>
  </section>;
}
