import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Checkbox, Form, Modal, Pagination, Select, Space, Table, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import {
  exchangeIssueLabels, exchangeSettingsSchema,
  type ExchangeFormat, type ExchangeRow, type ExchangeSettings,
} from '../../../../server/src/contracts/engineeringExchange';
import { Loading, NoData, QueryError } from '../../workspace/QueryState';
import { projectKey, workspaceError } from '../../workspace/api';
import { saveDownload } from '../documents/api';
import { engineeringExchangeApi as api } from './engineeringExchangeApi';
import './engineeringExchange.css';

const formats: Array<{ value: ExchangeFormat; label: string }> = [
  { value: 'eplan', label: 'EPLAN · список назначений XLSX' },
  { value: 'tia', label: 'TIA Portal V21 · теги ПЛК XLSX' },
  { value: 'masterscada', label: 'MasterSCADA 4D · PLCopen XML' },
];
const guide: Record<ExchangeFormat, string> = {
  eplan: 'Скопируйте четыре столбца из XLSX в настроенный список назначений выбранного CPU.',
  tia: 'Импортируйте XLSX в таблицу тегов выбранного CPU и проверьте совпадения имён и адресов.',
  masterscada: 'Импортируйте XML в узел. Связи с каналами протоколов задаются в проекте MasterSCADA.',
};
const rowColumns: ColumnsType<ExchangeRow> = [
  { title: 'Позиция и сигнал', width: 220, render: (_, row) => <div><strong>{row.designation}</strong><div>{row.signalName}</div></div> },
  { title: 'Исходный адрес', width: 115, dataIndex: 'address', render: value => value ?? '—' },
  { title: 'Адрес и тип', width: 110, render: (_, row) => <div>{row.logicalAddress ?? '—'}{row.dataType && <div>{row.dataType}</div>}</div> },
  { title: 'Имя тега', width: 230, dataIndex: 'tag', render: value => <code className="engineering-exchange-tag">{value}</code> },
  { title: 'Результат', width: 180, render: (_, row) => <div>
    {row.issue ? <Typography.Text type="danger">{exchangeIssueLabels[row.issue]}</Typography.Text> : 'Подходит'}
    {row.review === 'unchecked' && <div><Typography.Text type="secondary">Сигнал не проверен</Typography.Text></div>}
  </div> },
];

export function EngineeringExchange({ project, revisionId }: { project: number; revisionId?: string }) {
  const [controllerId, setController] = useState<string>();
  const [family, setFamily] = useState<ExchangeSettings['family']>();
  const [wordType, setWord] = useState<ExchangeSettings['wordType']>('INT');
  const [dwordType, setDword] = useState<ExchangeSettings['dwordType']>('REAL');
  const [format, setFormat] = useState<ExchangeFormat>('tia');
  const [request, setRequest] = useState<ExchangeSettings>();
  const [offset, setOffset] = useState(0);
  const [partial, setPartial] = useState<string>();
  const [failure, setFailure] = useState<string>();
  const [done, setDone] = useState<string>();
  const [downloading, setDownloading] = useState(false);
  const transfer = useRef<AbortController | null>(null);
  useEffect(() => () => transfer.current?.abort(), []);

  const baseKey = [...projectKey(project), 'engineering-exchange', revisionId] as const;
  const options = useInfiniteQuery({
    queryKey: [...baseKey, 'controllers'],
    queryFn: ({ pageParam, signal }) => api.options(project, revisionId, pageParam, signal),
    initialPageParam: 0,
    getNextPageParam: page => page.offset + page.items.length < page.total ? page.offset + page.items.length : undefined,
  });
  const preview = useQuery({
    queryKey: [...baseKey, 'preview', request, offset],
    queryFn: ({ signal }) => api.preview(project, request!, offset, signal),
    enabled: Boolean(request),
  });
  const optionsData = options.data?.pages[0];
  const summary = preview.data;
  const controllers = options.data?.pages.flatMap(page => page.items) ?? [];
  const settings = exchangeSettingsSchema.safeParse({ revisionId, controllerId, family, wordType, dwordType });

  function changeSetting(change: () => void) {
    setRequest(undefined);
    setFailure(undefined);
    setDone(undefined);
    setPartial(undefined);
    setOffset(0);
    change();
  }
  function showPreview() {
    if (!settings.success) return;
    setFailure(undefined);
    setDone(undefined);
    setPartial(undefined);
    if (request && offset === 0) void preview.refetch();
    else {
      setOffset(0);
      setRequest(settings.data);
    }
  }
  async function download() {
    if (!request || !summary || !summary.exportable || preview.isError || (summary.excluded && partial !== summary.fingerprint) || transfer.current) return;
    const controller = new AbortController();
    transfer.current = controller;
    setDownloading(true); setFailure(undefined); setDone(undefined);
    try {
      const file = await api.download(project, request, format, summary.fingerprint, partial === summary.fingerprint, controller.signal);
      if (!controller.signal.aborted) { saveDownload(file.blob, file.filename); setDone(file.filename); }
    } catch (error) {
      if (controller.signal.aborted) return;
      const details = workspaceError(error);
      setFailure(details.message);
      if (details.code === 'EXCHANGE_PREVIEW_CHANGED') { setRequest(undefined); setPartial(undefined); setOffset(0); }
    } finally {
      transfer.current = null;
      if (!controller.signal.aborted) setDownloading(false);
    }
  }

  if (options.isError && !optionsData) return <QueryError error={options.error} retry={options.refetch} />;
  if (options.isPending) return <Loading />;
  if (!controllers.length) return <NoData description="В выбранном источнике нет контроллеров" />;
  const busy = preview.isFetching || downloading;
  const excluded = summary?.excluded ?? 0;
  return <div className="engineering-exchange">
    <Typography.Text type="secondary">
      {optionsData?.revision ? `Выпуск №${optionsData.revision.number} · ${optionsData.revision.name}` : 'Текущие назначения I/O'}
    </Typography.Text>
    <Form layout="vertical" className="engineering-exchange-form">
      <Form.Item label="Контроллер" className="engineering-exchange-wide">
        <Select aria-label="Контроллер" showSearch optionFilterProp="label" placeholder="Выберите контроллер"
          disabled={busy} value={controllerId} onChange={value => changeSetting(() => setController(value))}
          options={controllers.map(controller => ({ value: controller.id, label: `${controller.cabinet} · ${controller.name}${controller.model ? ' · ' + controller.model : ''}` }))} />
        {options.hasNextPage && <Button size="small" loading={options.isFetchingNextPage} onClick={() => { void options.fetchNextPage(); }}>Ещё контроллеры</Button>}
      </Form.Item>
      <Form.Item label="Формат файла" className="engineering-exchange-wide">
        <Select aria-label="Формат файла" disabled={downloading} value={format} options={formats}
          onChange={value => { setFormat(value); setDone(undefined); setFailure(undefined); }} />
      </Form.Item>
      <Form.Item label="Серия CPU">
        <Select aria-label="Серия CPU" placeholder="Выберите серию" disabled={busy} value={family}
          onChange={value => changeSetting(() => setFamily(value))}
          options={[{ value: 's7_1200', label: 'S7-1200' }, { value: 's7_1500', label: 'S7-1500' }]} />
      </Form.Item>
      <Form.Item label="Аналоговое слово">
        <Select aria-label="Аналоговое слово" value={wordType} disabled={busy}
          onChange={value => changeSetting(() => setWord(value))}
          options={exchangeSettingsSchema.shape.wordType.options.map(value => ({ value, label: value }))} />
      </Form.Item>
      <Form.Item label="Аналоговое двойное слово">
        <Select aria-label="Аналоговое двойное слово" value={dwordType} disabled={busy}
          onChange={value => changeSetting(() => setDword(value))}
          options={exchangeSettingsSchema.shape.dwordType.options.map(value => ({ value, label: value }))} />
      </Form.Item>
    </Form>
    <Typography.Text type="secondary">{guide[format]}</Typography.Text>
    <Space wrap>
      <Button type="primary" disabled={!settings.success || downloading} loading={preview.isFetching} onClick={showPreview}>Предпросмотр</Button>
    </Space>
    {preview.isError && request && <QueryError error={preview.error} retry={preview.refetch} />}
    {summary && <>
      <div className="engineering-exchange-summary">
        <span>К выгрузке <strong>{summary.exportable}</strong></span>
        <span>Пропусков <strong>{summary.excluded}</strong></span>
        <span>Непроверенных <strong>{summary.unreviewed}</strong></span>
        <span>Без канала во всём проекте <strong>{summary.projectUnassigned}</strong></span>
      </div>
      <Table size="small" rowKey="instanceId" columns={rowColumns} scroll={{ x: 855 }}
        dataSource={summary.items} pagination={false} locale={{ emptyText: 'На контроллере нет назначенных физических сигналов' }} />
      {summary.total > summary.limit && <Pagination size="small" current={1 + offset / summary.limit}
        pageSize={summary.limit} total={summary.total} disabled={busy} showSizeChanger={false}
        onChange={page => setOffset((page - 1) * summary.limit)} />}
      {excluded > 0 && <Checkbox checked={partial === summary.fingerprint} disabled={busy}
        onChange={event => setPartial(event.target.checked ? summary.fingerprint : undefined)}>Выгрузить только подходящие строки</Checkbox>}
      <Space wrap><Button disabled={!summary.exportable || preview.isFetching || preview.isError || Boolean(excluded && partial !== summary.fingerprint)}
        loading={downloading} onClick={() => { void download(); }}>Скачать файл</Button></Space>
    </>}
    {failure && <Alert type="error" showIcon message={failure} />}
    {done && <Alert type="success" showIcon message={`Подготовлен ${done}`} />}
  </div>;
}

export function RevisionEngineeringExchange({ project, revisionId }: { project: number; revisionId: string }) {
  const [open, setOpen] = useState(false);
  return <>
    <Button onClick={() => setOpen(true)}>Инженерный обмен</Button>
    <Modal title="Инженерный обмен выпуска" open={open} destroyOnClose onCancel={() => setOpen(false)} footer={null} width={920}>
      {open && <EngineeringExchange project={project} revisionId={revisionId} />}
    </Modal>
  </>;
}
