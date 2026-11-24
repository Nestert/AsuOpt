import { useEffect, useState } from 'react';
import { Alert, Button, Modal, Radio, Space } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { documentsApi, saveDownload } from './api';
import { projectKey, workspaceError } from '../../workspace/api';
import { Loading, QueryError } from '../../workspace/QueryState';
import PdfTextSearch from './PdfTextSearch';
import { PdfPageImage } from './PdfGraphics';

export interface PdfViewerTarget { documentId: number; versionId: number; filename: string; page?: number | null }
function VersionPage({ projectId, target, page }: { projectId: number; target: PdfViewerTarget; page: number }) {
  const image = useQuery({
    queryKey: [...projectKey(projectId), 'pdf-version-preview', target.documentId, target.versionId, page],
    queryFn: ({ signal }) => documentsApi.previewPage(projectId, target.documentId, target.versionId, page, signal),
  });
  if (image.isError) return <QueryError error={image.error} retry={image.refetch} />;
  if (!image.data) return <Loading />;
  return <PdfPageImage image={image.data} label={`Страница ${page} · ${target.filename}`} />;
}

export default function PdfViewer({ projectId, target, onClose }: { projectId: number; target: PdfViewerTarget; onClose: () => void }) {
  const [url, setUrl] = useState<string>(), [blob, setBlob] = useState<Blob>(), [error, setError] = useState<string>(), [attempt, setAttempt] = useState(0);
  const [page, setPage] = useState(target.page ?? 1);
  const [showSearch, setShowSearch] = useState(false);
  const [mode, setMode] = useState<'page' | 'pdf'>(target.page ? 'page' : 'pdf');
  useEffect(() => {
    const controller = new AbortController(); let objectUrl: string | undefined;
    setUrl(undefined); setBlob(undefined); setError(undefined);
    void documentsApi.download(projectId, target.documentId, target.versionId, controller.signal).then(async file => {
      if (controller.signal.aborted) return;
      if ((await file.slice(0, 5).text()) !== '%PDF-') throw new Error('Эта версия не является PDF. Скачайте файл из документа.');
      if (controller.signal.aborted) return;
      const pdf = new Blob([file], { type: 'application/pdf' }); objectUrl = URL.createObjectURL(pdf); setBlob(pdf); setUrl(objectUrl);
    }).catch(failure => { if (!controller.signal.aborted) setError(workspaceError(failure).message); });
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [projectId, target.documentId, target.versionId, attempt]);
  return <Modal open title={target.filename} width={Math.min(1100, window.innerWidth - 32)} onCancel={onClose} footer={<Space>{error && <Button onClick={() => setAttempt(current => current + 1)}>Повторить</Button>}<Button disabled={!blob} onClick={() => { if (blob) saveDownload(blob, target.filename); }}>Скачать PDF</Button><Button onClick={onClose}>Закрыть</Button></Space>}>
    <div className="pdf-inspection">
      <Space wrap>
        <Button aria-expanded={showSearch} onClick={() => setShowSearch(value => !value)}>Поиск по тексту</Button>
        <Radio.Group aria-label="Просмотр PDF" value={mode} onChange={event => setMode(event.target.value)}
          options={[{ value: 'page', label: 'Страница' }, { value: 'pdf', label: 'PDF целиком' }]} />
      </Space>
      {showSearch && <PdfTextSearch project={projectId} target={target} onPage={number => { setPage(number); setMode('page'); }} />}
      <Alert type="info" showIcon message={`Страница ${page} · ${target.filename}`} />
      {mode === 'page' ? <VersionPage key={page} projectId={projectId} target={target} page={page} />
        : error ? <Alert type="error" showIcon message={error} /> : !url ? <Loading />
        : <iframe className="pdf-viewer-frame" title={`PDF ${target.filename}`} src={`${url}#page=${page}`} />}
    </div>
  </Modal>;
}
