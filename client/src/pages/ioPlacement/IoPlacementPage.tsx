import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, Input, Select, Space, Table, Tabs, Tag, Typography } from 'antd';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { channelListSchema, type ChannelDto, type IoEntityKind } from '../../../../server/src/contracts/ioPlacement';
import { projectKey, workspaceError } from '../../workspace/api';
import { QueryError } from '../../workspace/QueryState';
import { useProject } from '../../contexts/ProjectContext';
import { ioPlacementApi as api } from './api';
import { PlacementTree, type TreeSelection } from './PlacementTree';
import { ChannelCard } from './ChannelCard';
import { IoCapacity } from './IoCapacity';
import { IoAudit } from './IoAudit';
import { StructurePanel } from './StructurePanel';
import { DefinitionPanel } from './DefinitionPanel';
import { IoExportPanel } from './IoExportPanel';
import { IoProposalPanel } from './IoProposalPanel';
import { useIoGuard } from './useIoGuard';
import './ioPlacement.css';
const types = ['AI', 'AO', 'DI', 'DO'];
const fields: Record<IoEntityKind, string> = { cabinet: 'cabinetId', controller: 'controllerId', station: 'stationId', module: 'moduleId' };
const validId = (value: string | null) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value ?? '') ? value!.toLowerCase() : undefined;
export default function IoPlacementPage() {
  const { currentProjectId, currentProject } = useProject(), project = currentProjectId!, readonly = currentProject?.status === 'archived' || currentProject?.role === 'reader';
  const { channelId } = useParams(), [url, setUrl] = useSearchParams(), navigate = useNavigate(), guard = useIoGuard();
  const rawPage = Number(url.get('page') ?? 1), page = Number.isSafeInteger(rawPage) && rawPage > 0 && rawPage <= 1000000 ? rawPage : 1;
  const tab = ['channels', 'structure', 'catalog', 'capacity', 'audit'].includes(url.get('tab') ?? '') ? url.get('tab')! : 'channels';
  const raw = { q: url.get('q') ?? '', ioType: url.get('ioType') ?? undefined, state: url.get('state') ?? 'all', limit: 25, offset: (page - 1) * 25,
    cabinetId: url.get('cabinetId') ?? undefined, controllerId: url.get('controllerId') ?? undefined, stationId: url.get('stationId') ?? undefined, moduleId: url.get('moduleId') ?? undefined };
  const parsed = channelListSchema.safeParse(raw), params = parsed.success ? parsed.data : channelListSchema.parse({});
  const list = useQuery({ queryKey: [...projectKey(project), 'io', 'channels', params], queryFn: ({ signal }) => api.channels(project, params, signal), enabled: tab === 'channels' && parsed.success });
  const selected = (Object.keys(fields) as IoEntityKind[]).reverse().map(kind => ({ kind, id: params[fields[kind] as 'cabinetId'] })).find(item => !!item.id) as TreeSelection | undefined;
  const patch = (changes: Record<string, string | undefined>, resetPage = true) => {
    const next = new URLSearchParams(url); if (resetPage) next.delete('page');
    for (const [key, value] of Object.entries(changes)) { if (value) next.set(key, value); else next.delete(key); }
    setUrl(next);
  };
  const select = (node?: TreeSelection) => { patch({ cabinetId: undefined, controllerId: undefined, stationId: undefined, moduleId: undefined, ...(node ? { [fields[node.kind]]: node.id } : {}) }); };
  const [downloadError, setDownloadError] = useState<string>(), [done, setDone] = useState<string>();
  const downloadController = useRef<AbortController | null>(null);
  useEffect(() => () => downloadController.current?.abort(), []);
  const download = async () => {
    const controller = new AbortController(); downloadController.current = controller; guard.begin(); setDownloadError(undefined); setDone(undefined);
    try {
      const result = await api.download(project, { scope: { mode: 'all' } }, controller.signal);
      if (controller.signal.aborted) return;
      const blobUrl = URL.createObjectURL(result.blob), anchor = document.createElement('a'); anchor.href = blobUrl; anchor.download = result.filename;
      document.body.appendChild(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(blobUrl), 1000); setDone(result.filename);
    } catch (value) { if (!controller.signal.aborted) setDownloadError(workspaceError(value).message); }
    finally { if (downloadController.current === controller) { downloadController.current = null; guard.end(); } }
  };
  const close = () => guard.leave(() => { void navigate('/projects/' + project + '/io' + (url.size ? '?' + url.toString() : '')); });
  return <div className="page io-page"><div className="page-title"><Typography.Title level={3}>Размещение I/O</Typography.Title><Typography.Text type="secondary">Структура оборудования, физические подключения и проверяемый резерв</Typography.Text></div>
    <Space wrap><Button disabled={guard.busy || guard.dirty || !!channelId || url.get('ioExport') === '1'} onClick={() => patch({ ioProposal: '1' }, false)}>Автоподбор свободных каналов</Button><Link to={'/projects/' + project + '/signal-instances'}>Отдельные сигналы</Link><Button aria-label="Скачать распределение XLSX" loading={guard.busy && !!downloadController.current} disabled={guard.busy || guard.dirty} onClick={() => { void download(); }}>Распределение XLSX · весь проект</Button><Button disabled={guard.busy || guard.dirty} onClick={() => patch({ ioExport: '1' }, false)}>Настроить экспорт распределения</Button>{downloadController.current && <Button onClick={() => downloadController.current?.abort()}>Отменить скачивание</Button>}</Space>
    {readonly && <Alert type="info" showIcon message={currentProject?.status === 'archived' ? 'Архивный проект доступен только для чтения.' : 'У вас доступ на чтение проекта.'} />}{downloadError && <Alert type="error" showIcon message={downloadError} />}{done && <Alert type="success" showIcon message={'Файл подготовлен: ' + done} />}
    <Tabs destroyInactiveTabPane activeKey={tab} onChange={tab => patch({ tab, page: undefined })} items={[
      { key: 'channels', label: 'Каналы', children: <div className="io-workspace"><Card><PlacementTree project={project} selected={selected} onSelect={select} /></Card><Card>
        <Space wrap className="io-filters"><Input.Search key={params.q} aria-label="Поиск каналов" placeholder="Модуль, канал или устройство" defaultValue={params.q} maxLength={255} allowClear onSearch={q => patch({ q: q || undefined })} /><Select aria-label="Тип I/O канала" allowClear placeholder="Все типы" value={params.ioType} options={types.map(value => ({ value, label: value }))} onChange={ioType => patch({ ioType })} /><Select aria-label="Занятость каналов" value={params.state} options={[{ value: 'all', label: 'Все каналы' }, { value: 'free', label: 'Свободные' }, { value: 'occupied', label: 'Занятые' }, { value: 'unknown', label: 'Неизвестный интерфейс' }]} onChange={state => patch({ state })} /><Button onClick={() => select()}>Вся структура</Button></Space>
        {!parsed.success ? <Alert type="error" message="Некорректные параметры URL" action={<Button onClick={() => setUrl(new URLSearchParams())}>Сбросить фильтры</Button>} /> : list.isError ? <QueryError error={list.error} retry={list.refetch} /> : <Table<ChannelDto> rowKey="id" loading={list.isPending || list.isFetching} dataSource={list.data?.items ?? []} scroll={{ x: 850 }} pagination={{ current: page, pageSize: 25, total: list.data?.total ?? 0, showSizeChanger: false, onChange: page => patch({ page: String(page) }, false) }} locale={{ emptyText: 'Каналы не найдены. Установите модули в структуре I/O или измените фильтры.' }} columns={[
          { title: 'Канал', render: (_, row) => <Link to={'/projects/' + project + '/io/' + row.id + (url.size ? '?' + url.toString() : '')}>{row.label}</Link> },
          { title: 'Расположение', render: (_, row) => <div className="io-path">{row.path.cabinet} / {row.path.controller}<br />{row.path.station} / {row.path.module}<br /><Typography.Text type="secondary">Слоты: {row.path.slotLabels.join(', ')}</Typography.Text></div> },
          { title: 'Режимы', render: (_, row) => [...new Set(row.modes.map(mode => mode.ioType))].join(', ') }, { title: 'Сигнал', render: (_, row) => row.assignment ? <Link to={'/projects/' + project + '/signal-instances/' + row.assignment.instanceId}>{row.assignment.designation} · {row.assignment.engineeringName ?? 'Без имени'}</Link> : <Tag>Свободен</Tag> },
          { title: 'Адрес', render: (_, row) => row.assignment?.address ?? '—' }, { title: 'Статус', render: (_, row) => <>{row.assignment?.pinned && <Tag color="blue">Закреплено</Tag>}{row.unknownInterfaces && <Tag color="orange">Интерфейс неизвестен</Tag>}</> },
        ]} />}
      </Card></div> }, { key: 'structure', label: 'Оборудование', children: <StructurePanel project={project} readonly={readonly} url={url} patch={patch} guard={guard} /> }, { key: 'catalog', label: 'Каталог модулей', children: <DefinitionPanel project={project} readonly={readonly} url={url} patch={patch} guard={guard} /> }, { key: 'capacity', label: 'Потребность и резерв', children: <IoCapacity project={project} /> }, { key: 'audit', label: 'История размещения', children: <IoAudit project={project} page={page} changePage={page => patch({ page: String(page) }, false)} /> },
    ]} />
    {url.get('ioExport') === '1' && <IoExportPanel key={project} project={project} url={url} patch={patch} guard={guard} close={() => patch({ ioExport: undefined }, false)} />}
    {url.get('ioProposal') === '1' && url.get('ioExport') !== '1' && !channelId && <IoProposalPanel key={project} project={project} readonly={readonly} url={url} patch={patch} guard={guard} close={() => patch({ ioProposal: undefined }, false)} />}
    {channelId && <ChannelCard key={project+':'+channelId} project={project} id={channelId} instanceId={validId(url.get('instanceId'))} readonly={readonly} guard={guard} close={close} />}
  </div>;
}
