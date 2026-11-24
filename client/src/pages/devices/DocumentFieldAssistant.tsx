import { useState } from 'react';
import { Alert, Button, Checkbox, Modal, Space, Tag, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import type { DocumentField, DocumentFieldPreview, DocumentFieldSuggestion } from '../../../../server/src/contracts/documentFieldAssistant';
import type { DeviceDocumentLink } from '../../../../server/src/contracts/deviceDocuments';
import { kipLabels } from '../../../../server/src/contracts/devices';
import { apiClient } from '../../services/api';
import { projectKey } from '../../workspace/api';
import { Loading, QueryError } from '../../workspace/QueryState';
import type { PdfViewerTarget } from '../documents/PdfViewer';
import './documentFieldAssistant.css';

export type DocumentFieldDraft = Partial<Record<DocumentField, string>>;
export type StageDocumentFields = (values: DocumentFieldDraft, updatedAt: string | null) => boolean;
const statusLabels: Record<DocumentFieldSuggestion['state'], string> = {
  fill: 'Поле пустое', different: 'Отличается', match: 'Совпадает', ambiguous: 'Несколько значений',
};
const stageable = ({ state }: DocumentFieldSuggestion) => state === 'fill' || state === 'different';

export function DocumentFieldAssistant({ link, onClose, onPage, onStage }: {
  link: DeviceDocumentLink; onClose: () => void; onPage: (page: PdfViewerTarget) => void; onStage?: StageDocumentFields;
}) {
  const [first, setFirst] = useState<number>();
  const [selected, setSelected] = useState<DocumentField[]>([]);
  const [stale, setStale] = useState(false);
  const { projectId, deviceId, id, resolvedVersionId } = link;
  const preview = useQuery({
    queryKey: [...projectKey(projectId), 'document-field-assistant', deviceId, id, resolvedVersionId, first],
    queryFn: async ({ signal }) => (await apiClient.get<DocumentFieldPreview>(
      `/v2/projects/${projectId}/devices/${deviceId}/documents/${id}/field-assistant`,
      { params: { versionId: resolvedVersionId, first }, signal },
    )).data,
  });
  const data = preview.data;
  const inspection = data?.inspection;
  const scanned = inspection && 'pageCount' in inspection ? inspection : undefined;
  const canStage = Boolean(onStage && scanned && !scanned.truncated && !preview.isFetching && !preview.isError && !stale);
  const selectedFields = data?.suggestions.filter(item => stageable(item) && selected.includes(item.field)) ?? [];
  function selectPage(page: number) {
    setFirst(page);
    setSelected([]);
    setStale(false);
  }
  function stage() {
    if (!onStage || !canStage || !data || !selectedFields.length) return;
    const values = Object.fromEntries(selectedFields.map(item => [item.field, item.candidates[0].value]));
    if (onStage(values, data.deviceUpdatedAt)) onClose();
    else setStale(true);
  }
  return <Modal open title="Проверка полей по PDF" width={680} onCancel={onClose}
    footer={<Space wrap><Button onClick={onClose}>Закрыть</Button>{onStage && <Button type="primary" onClick={stage}
      disabled={!canStage || !selectedFields.length}>В черновик</Button>}</Space>}>
    <div className="document-field-assistant">
      {preview.isError ? <QueryError error={preview.error} retry={preview.refetch} /> : !data ? <Loading /> : <>
        <Typography.Text className="document-field-source">{data.source.name} · v{data.source.versionNumber}</Typography.Text>
        {inspection?.status === 'unavailable' && <Alert type="warning" message={{
          invalid_pdf: 'Не удалось прочитать PDF', protected_pdf: 'PDF защищён паролем', empty_pdf: 'В PDF нет страниц',
        }[inspection.reason]} />}
        {inspection?.status === 'page_missing' && <Alert type="warning" message="Указанная страница отсутствует в PDF" />}
        {scanned && <>
          <Typography.Text type="secondary">
            {data.source.lockedPage !== null ? `Страница ${data.source.lockedPage} из ${scanned.pageCount}`
              : `Страницы ${scanned.firstPage}–${scanned.nextPage ? scanned.nextPage - 1 : scanned.pageCount} из ${scanned.pageCount}`}
          </Typography.Text>
          {scanned.unreadablePages.length > 0 && <Alert type="warning" message="Текст извлечён частично"
            description={`Проверьте изображения и графику на страницах ${scanned.unreadablePages.join(', ')}.`} />}
          {scanned.truncated && <Alert type="warning" message="Найдено больше 50 строк"
            description="Для переноса полей привяжите PDF к конкретной странице." />}
          {data.suggestions.length === 0 && <Typography.Text>В извлечённом тексте этого диапазона нет явно подписанных полей производителя или артикула.</Typography.Text>}
          {data.suggestions.map(item => <section key={item.field} className="document-field-result">
            <Space wrap>
              {onStage && stageable(item) ? <Checkbox disabled={!canStage} checked={selected.includes(item.field)}
                onChange={event => setSelected(fields => event.target.checked ? [...fields, item.field]
                  : fields.filter(field => field !== item.field))}>{kipLabels[item.field]}</Checkbox>
                : <Typography.Text strong>{kipLabels[item.field]}</Typography.Text>}
              <Tag color={item.state === 'different' || item.state === 'ambiguous' ? 'gold' : undefined}>{statusLabels[item.state]}</Tag>
            </Space>
            <dl><div><dt>В карточке</dt><dd>{item.current?.trim() ? item.current : '—'}</dd></div></dl>
            <ul>{item.candidates.map(candidate => <li key={JSON.stringify([candidate.page, candidate.value])}>
              <Typography.Text>{candidate.evidence}</Typography.Text>
              <Button type="link" size="small" onClick={() => onPage({
                documentId: data.source.documentId, versionId: data.source.versionId, filename: data.source.filename, page: candidate.page,
              })}>Страница {candidate.page}</Button>
            </li>)}</ul>
          </section>)}
          {stale && <Alert type="warning" message="Карточка изменилась"
            action={<Button size="small" onClick={() => { setStale(false); setSelected([]); void preview.refetch(); }}>Обновить проверку</Button>} />}
          {data.source.lockedPage === null && <Space wrap>
            {scanned.firstPage > 1 && <Button onClick={() => selectPage(Math.max(1, scanned.firstPage - 25))}>Предыдущие страницы</Button>}
            {scanned.nextPage !== null && <Button onClick={() => selectPage(scanned.nextPage!)}>Следующие страницы</Button>}
          </Space>}
        </>}
      </>}
    </div>
  </Modal>;
}
