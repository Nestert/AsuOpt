import { useEffect, useState } from 'react';
import { Alert, Button, Modal, Space } from 'antd';
import { documentsApi, saveDownload } from './api';
import { workspaceError } from '../../workspace/api';
import { Loading } from '../../workspace/QueryState';

export interface PdfViewerTarget { documentId: number; versionId: number; filename: string; page?: number | null }
export default function PdfViewer({ projectId, target, onClose }: { projectId: number; target: PdfViewerTarget; onClose: () => void }) {
  const [url, setUrl] = useState<string>(), [blob, setBlob] = useState<Blob>(), [error, setError] = useState<string>(), [attempt, setAttempt] = useState(0);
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
    {error ? <Alert type="error" showIcon message={error} /> : !url ? <Loading /> : <><Alert type="info" showIcon message={`Версия загружена через авторизованный доступ${target.page ? ` · страница ${target.page}` : ''}`} description="Если встроенный просмотр недоступен в браузере, скачайте PDF." /><iframe className="pdf-viewer-frame" title={`PDF ${target.filename}`} src={`${url}#page=${target.page ?? 1}`} /></>}
  </Modal>;
}
