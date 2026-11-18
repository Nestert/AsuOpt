import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Checkbox, Input, Modal, Pagination, Radio } from 'antd';
import { DownloadOutlined } from '@ant-design/icons';
import type { ReleasePackageInput, ReleasePackagePreview } from '../../../../server/src/contracts/revisionPackages';
import type { RevisionDetailDto } from '../../../../server/src/contracts/revisions';
import { Loading, NoData, QueryError } from '../../workspace/QueryState';
import { workspaceError } from '../../workspace/api';
import { saveDownload } from '../documents/api';
import { revisionsApi } from './api';

const limit = 10;
type Review = { input: ReleasePackageInput; preview: ReleasePackagePreview };

function PackageReview({ review }: { review: ReleasePackagePreview }) {
  const format = review.template.questionnaireFormat.toUpperCase();
  return <section className="release-package-review" aria-label="Состав пакета">
    <strong>{review.template.name} · версия {review.template.version}</strong>
    <div className="release-package-counts">
      <span>Позиций: {review.devices}</span>
      <span>Назначений: {review.assignments}</span>
      <span>Документов: {review.files.length}</span>
    </div>
    <ul>
      <li>Реестр устройств XLSX</li>
      <li>I/O list XLSX</li>
      <li>Опросные листы {format}</li>
      <li>Манифест с SHA-256 файлов</li>
    </ul>
    {review.files.length > 0 && <details><summary>Версии документов в пакете ({review.files.length})</summary>
      <ul>{review.files.map(file => <li key={file.id}><strong>{file.documentName}</strong> · v{file.versionNumber} · {file.filename}</li>)}</ul>
    </details>}
  </section>;
}

function PackageDialog({ revision, close }: { revision: RevisionDetailDto; close: () => void }) {
  const { id, projectId: project } = revision;
  const [template, setTemplate] = useState<ReleasePackageInput['template']>('engineering-v1');
  const [scope, setScope] = useState<'all' | 'selected'>('all');
  const [devices, setDevices] = useState<Map<number, string>>(() => new Map());
  const [devicePage, setDevicePage] = useState(1);
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [q, setQ] = useState('');
  const [documentScope, setDocumentScope] = useState<'all' | 'selected'>('all');
  const [documents, setDocuments] = useState<Set<number>>(() => new Set());
  const [documentPage, setDocumentPage] = useState(1);
  const [review, setReview] = useState<Review>();
  const [error, setError] = useState<string>();
  const [downloaded, setDownloaded] = useState<{ checksum?: string }>();
  const [busy, setBusy] = useState<'preview' | 'download'>();
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  const offset = (devicePage - 1) * limit;
  const optionsKey = ['project', project, 'revision-package-options', id] as const;
  const options = useQuery({ queryKey: [...optionsKey, '', 1],
    queryFn: ({ signal }) => revisionsApi.packageOptions(project, id, { q: '', offset: 0, limit }, signal) });
  const query = useQuery({ queryKey: [...optionsKey, q, devicePage],
    queryFn: ({ signal }) => revisionsApi.packageOptions(project, id, { q, offset, limit }, signal),
    enabled: scope === 'selected' && !selectedOnly });

  const update = (change: () => void) => {
    setReview(undefined); setError(undefined); setDownloaded(undefined); change();
  };
  const toggleDevice = (deviceId: number, designation: string, checked: boolean) => update(() => {
    const next = new Map(devices);
    if (checked) next.set(deviceId, designation);
    else next.delete(deviceId);
    setDevices(next);
    if (selectedOnly && devicePage > Math.max(1, Math.ceil(next.size / limit))) setDevicePage(devicePage - 1);
  });
  const toggleDocument = (versionId: number, checked: boolean) => update(() => {
    const next = new Set(documents);
    if (checked) next.add(versionId); else next.delete(versionId);
    setDocuments(next);
  });
  const input: ReleasePackageInput = {
    template,
    scope: scope === 'all' ? { mode: 'all' } : { mode: 'selected', deviceIds: [...devices.keys()].sort((a, b) => a - b) },
    ...(documentScope === 'selected' ? { documentVersionIds: [...documents].sort((a, b) => a - b) } : {}),
  };

  async function perform(action: 'preview' | 'download') {
    if (controller.current || (action === 'download' && !review)) return;
    const next = new AbortController(); controller.current = next;
    setBusy(action); setError(undefined); setDownloaded(undefined);
    if (action === 'preview') setReview(undefined);
    try {
      if (action === 'preview') {
        const preview = await revisionsApi.packagePreview(project, id, input, next.signal);
        if (!next.signal.aborted) setReview({ input, preview });
      } else if (review) {
        const file = await revisionsApi.packageDownload(project, id, review.input, revision.number, next.signal);
        if (!next.signal.aborted) {
          saveDownload(file.blob, file.filename);
          setDownloaded({ checksum: file.checksum });
        }
      }
    } catch (reason) {
      if (!next.signal.aborted) setError(workspaceError(reason).message);
    } finally {
      if (!next.signal.aborted) { controller.current = null; setBusy(undefined); }
    }
  }

  const templates = options.data?.templates ?? [];
  const templateAllowed = templates.some(item => item.id === template);
  return <Modal open width={820} className="release-package-modal" title="Пакет выдачи" onCancel={close}
    footer={<div className="release-package-actions">
      <Button onClick={close}>{busy ? 'Отменить' : 'Закрыть'}</Button>
      <Button disabled={!templateAllowed || Boolean(busy) || (scope === 'selected' && devices.size === 0)}
        loading={busy === 'preview'} onClick={() => { void perform('preview'); }}>Проверить комплект</Button>
      <Button icon={<DownloadOutlined aria-hidden />} type="primary" disabled={!review || Boolean(busy)} loading={busy === 'download'}
        onClick={() => { void perform('download'); }}>Скачать ZIP</Button>
    </div>}>
    <div className="release-package">
      <p className="release-package-title">Выпуск №{revision.number} · {revision.name}</p>
      {error && <Alert showIcon type="error" message={error} />}
      {downloaded && <Alert showIcon type="success" message="ZIP передан браузеру" description={downloaded.checksum &&
        <details className="revision-checksum"><summary>SHA-256 ZIP</summary><code>{downloaded.checksum}</code></details>} />}
      <fieldset className="release-package-section" disabled={Boolean(busy)}>
        <legend>Шаблон</legend>
        {!templates.length && (options.isError ? <QueryError error={options.error} retry={options.refetch} />
          : options.isPending ? <Loading /> : <span className="revision-meta">Для этого выпуска нет доступных шаблонов</span>)}
        <Radio.Group value={template} onChange={event => update(() => setTemplate(event.target.value))} className="release-package-options">
          {templates.map(item => <Radio key={item.id} value={item.id}>{item.name} · v{item.version} · {item.questionnaireFormat.toUpperCase()}</Radio>)}
        </Radio.Group>
      </fieldset>
      <fieldset className="release-package-section" disabled={Boolean(busy)}>
        <legend>Область отчётов</legend>
        <Radio.Group value={scope} onChange={event => update(() => setScope(event.target.value))} className="release-package-options">
          <Radio value="all">Все позиции выпуска</Radio><Radio value="selected">Выбранные позиции</Radio>
        </Radio.Group>
        {scope === 'selected' && <>
          <div className="release-package-controls">
            <Input.Search aria-label="Поиск позиций выпуска" placeholder="Обозначение, тип или код системы" allowClear
              enterButton="Найти" maxLength={255} disabled={selectedOnly || Boolean(busy)} onSearch={value => { setQ(value.trim()); setDevicePage(1); }} />
            <Checkbox checked={selectedOnly} onChange={event => { setSelectedOnly(event.target.checked); setDevicePage(1); }}>Только выбранные ({devices.size})</Checkbox>
          </div>
          {selectedOnly ? <ul className="release-package-list">
            {[...devices].slice(offset, offset + limit).map(([key, designation]) => <li key={key}><Checkbox checked
              onChange={() => toggleDevice(key, designation, false)}>{designation}</Checkbox></li>)}
            {devices.size === 0 && <li className="revision-meta">Позиции не выбраны</li>}
          </ul> : query.isError ? <QueryError error={query.error} retry={query.refetch} /> : query.isPending ? <Loading />
            : !query.data.devices.items.length ? <NoData description="Позиции выпуска не найдены" />
            : <ul className="release-package-list" aria-label="Позиции выпуска">{query.data.devices.items.map(item => <li key={item.id}>
              <Checkbox aria-label={item.designation} checked={devices.has(item.id)} disabled={!devices.has(item.id) && devices.size >= 10_000}
                onChange={event => toggleDevice(item.id, item.designation, event.target.checked)}>
                <strong>{item.designation}</strong><span className="revision-meta">{item.deviceType} · {item.systemCode || 'Без системы'}</span>
              </Checkbox>
            </li>)}</ul>}
          <Pagination size="small" current={devicePage} pageSize={limit} total={selectedOnly ? devices.size : query.data?.devices.total ?? 0}
            showSizeChanger={false} hideOnSinglePage onChange={setDevicePage} />
        </>}
      </fieldset>
      <fieldset className="release-package-section" disabled={Boolean(busy)}>
        <legend>Документы ({revision.fileCount})</legend>
        <Radio.Group value={documentScope} onChange={event => update(() => setDocumentScope(event.target.value))} className="release-package-options">
          <Radio value="all">Все документы выпуска</Radio><Radio value="selected">Выбрать документы</Radio>
        </Radio.Group>
        {documentScope === 'selected' && <>
          <span className="revision-meta">Выбрано документов: {documents.size}</span>
          <ul className="release-package-list" aria-label="Версии документов выпуска">
            {revision.files.slice((documentPage - 1) * limit, documentPage * limit).map(file => <li key={file.id}>
              <Checkbox checked={documents.has(file.id)} onChange={event => toggleDocument(file.id, event.target.checked)}>
                <strong>{file.documentName} · v{file.versionNumber}</strong><span className="revision-meta">{file.filename}</span>
              </Checkbox>
            </li>)}
          </ul>
          <Pagination size="small" current={documentPage} pageSize={limit} total={revision.files.length} showSizeChanger={false}
            hideOnSinglePage onChange={setDocumentPage} />
        </>}
      </fieldset>
      {review && <PackageReview review={review.preview} />}
      {busy === 'download' && <div className="revision-meta" role="status">Формируется архив и проверяются контрольные суммы.</div>}
    </div>
  </Modal>;
}

export function ReleasePackageAction({ revision }: { revision: RevisionDetailDto }) {
  const [open, setOpen] = useState(false);
  return <div className="release-package-entry">
    <Button onClick={() => setOpen(true)}>Пакет выдачи</Button>
    {open && <PackageDialog revision={revision} close={() => setOpen(false)} />}
  </div>;
}
