import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Alert, App, Button, Checkbox, Drawer, Dropdown, Input, Modal, Select, Space, Splitter, Table, Tag, Typography, Grid } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { AppstoreOutlined, DownloadOutlined, FilterOutlined, PlusOutlined, SettingOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useProject } from '../../contexts/ProjectContext';
import { useAuth } from '../../contexts/AuthContext';
import { deviceLabels } from '../../../../server/src/contracts/devices';
import { projectKey, workspaceApi, workspaceError, type DeviceDTO, type SignalCounts } from '../../workspace/api';
import { QueryError } from '../../workspace/QueryState';
import DeviceTreePanel from './DeviceTreePanel';
import EngineeringFilters from './EngineeringFilters';
import { deviceFacetSchema, engineeringConditionsSchema, engineeringFilterLabels } from '../../../../server/src/contracts/deviceFilters';
import DeviceCard from './DeviceCard';
import BatchEditor from './BatchEditor';
import ExportPanel, { exportFilter } from '../exchange/ExportPanel';
import { defaultColumns, deviceListState, devicePageSize, deviceViewConfiguration } from './state';
import { useAccountProfile } from '../account/api';
import { SavedDeviceViewsPanel } from './SavedDeviceViewsPanel';
export default function DevicesPage() {
  const { currentProjectId, currentProject } = useProject(); const projectId = currentProjectId!;
  const { user } = useAuth(); const { message } = App.useApp();
  const client = useQueryClient(); const navigate = useNavigate(); const { deviceId: deviceParam } = useParams();
  const [params, setParams] = useSearchParams();
  const profile = useAccountProfile();
  const defaultSize = profile.data?.preferences.devicePageSize;
  const filters = useMemo(() => deviceListState(params, defaultSize), [params, defaultSize]);
  const waitingForDefault = devicePageSize(params) === undefined && profile.isPending && profile.fetchStatus === 'fetching';
  const query = useQuery({ queryKey: [...projectKey(projectId), 'devices', filters], queryFn: ({ signal }) => workspaceApi.list(projectId, filters, signal), enabled: !waitingForDefault });
  const summary = useQuery({ queryKey: [...projectKey(projectId), 'summary'], queryFn: ({ signal }) => workspaceApi.summary(projectId, signal) });
  const groups = useQuery({ queryKey: [...projectKey(projectId), 'groups'], queryFn: ({ signal }) => workspaceApi.groups(projectId, signal) });
  const catalog = useQuery({ queryKey: ['signal-catalog'], queryFn: ({ signal }) => workspaceApi.signals(signal) });
  const panelRef = useRef<HTMLDivElement>(null); const headingRef = useRef<HTMLDivElement>(null); const selectionRef = useRef<HTMLDivElement>(null);
  const [tableHeight, setTableHeight] = useState(420);
  const [selected, setSelected] = useState<number[]>([]); const [batch, setBatch] = useState(false); const [treeOpen, setTreeOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false), [engineeringOpen, setEngineeringOpen] = useState(false);
  const engineering = engineeringConditionsSchema.safeParse(filters.conditions ?? []);
  const facet = deviceFacetSchema.safeParse(filters.facet);
  const activeFilters = Boolean(['q', 'deviceType', 'dataCategory', 'systemCode', 'noSystem', 'conditions', 'facet'].some(field => filters[field]) || filters.hasSignals !== undefined || filters.hasDocuments !== undefined);
  const [search, setSearch] = useState(String(filters.q ?? ''));
  const screens = Grid.useBreakpoint(); const wide = !!screens.xl;
  const storageKey = `asuopt:views:${user?.id}:${projectId}`;
  const [columns, setColumns] = useState<string[]>(() => {
    try { const stored = JSON.parse(localStorage.getItem(`${storageKey}:columns`) ?? 'null'); return Array.isArray(stored) && stored.every((item) => typeof item === 'string') ? [...new Set(['posDesignation', ...stored])] : defaultColumns; } catch { return defaultColumns; }
  });
  const [viewsOpen, setViewsOpen] = useState(false);
  const viewsButton = useRef<HTMLButtonElement>(null);
  const closeViews = () => {
    setViewsOpen(false);
    requestAnimationFrame(() => viewsButton.current?.focus());
  };
  const [autoOpen, setAutoOpen] = useState(false); const [signalCategory, setSignalCategory] = useState<string>();
  const readonly = currentProject?.status === 'archived' || currentProject?.role === 'reader';
  const deviceId = deviceParam === 'new' ? 'new' : deviceParam && /^\d+$/.test(deviceParam) ? Number(deviceParam) : undefined;
  const filterIdentity = JSON.stringify([filters.q, filters.deviceType, filters.dataCategory, filters.systemCode, filters.noSystem, filters.conditions, filters.hasSignals, filters.hasDocuments, filters.facet]);
  useEffect(() => { setSelected([]); }, [projectId, filterIdentity]);
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const measure = () => setTableHeight(Math.max(120, panel.clientHeight - (headingRef.current?.offsetHeight ?? 60) - (selectionRef.current?.offsetHeight ?? 0) - (selected.length ? 12 : 0) - 108));
    const observer = new ResizeObserver(measure);
    observer.observe(panel); if (headingRef.current) observer.observe(headingRef.current); if (selectionRef.current) observer.observe(selectionRef.current);
    measure(); return () => observer.disconnect();
  }, [selected.length, wide]);
  useEffect(() => { setSearch(String(filters.q ?? '')); }, [filters.q]);
  useEffect(() => { localStorage.setItem(`${storageKey}:columns`, JSON.stringify(columns)); }, [columns, storageKey]);
  const patch = (values: Record<string, string | undefined>, resetPage = true) => { const next = new URLSearchParams(params); if (resetPage) next.delete('page'); for (const [key, value] of Object.entries(values)) { if (value === undefined || value === '') next.delete(key); else next.set(key, value); } setParams(next); };
  const open = (id: number | 'new') => { void navigate({ pathname: `/projects/${projectId}/devices/${id}`, search: params.toString() }); };
  const close = () => { void navigate({ pathname: `/projects/${projectId}/devices`, search: params.toString() }); };
  const auto = useMutation({ mutationFn: () => workspaceApi.autoAssign(projectId, { deviceIds: selected, signalCategory: signalCategory! }), onSuccess: async (result) => { await client.invalidateQueries({ queryKey: projectKey(projectId) }); setAutoOpen(false); void message.success(`Добавлено: ${result.created}. Сохранено существующих: ${result.preserved}`); }, onError: (error) => { void message.error(workspaceError(error).message); } });
  const allColumns: ColumnsType<DeviceDTO> = [{ title: 'Обозначение', key: 'posDesignation', dataIndex: 'posDesignation', fixed: 'left', width: 180, sorter: true, render: (value, row) => <Button type="link" className="position-link" title={value} onClick={() => open(row.id)}>{value}</Button> }, { title: 'Тип устройства', key: 'deviceType', dataIndex: 'deviceType', width: 155, sorter: true, ellipsis: true }, { title: 'Описание', key: 'description', dataIndex: 'description', width: 230, sorter: true, ellipsis: true }, { title: 'Система', key: 'systemCode', dataIndex: 'systemCode', width: 120, sorter: true, render: (value) => value || <span className="muted">Без системы</span> }, { title: 'Категория', key: 'dataCategory', dataIndex: 'dataCategory', width: 100, render: (value: 'kip' | 'zra' | 'unknown') => <Tag color={value === 'kip' ? 'blue' : value === 'zra' ? 'geekblue' : undefined}>{({ kip: 'КИП', zra: 'ЗРА', unknown: '—' })[value]}</Tag> }, { title: 'AI / AO / DI / DO', key: 'signalCounts', dataIndex: 'signalCounts', width: 150, render: (value: SignalCounts) => <span className="tabular">{value.AI} / {value.AO} / {value.DI} / {value.DO}</span> }, ...(['equipmentCode', 'lineNumber', 'cabinetName', 'plcType', 'exVersion', 'parentSystem'] as const).map((field) => ({ title: deviceLabels[field], key: field, dataIndex: field, width: 160, ellipsis: true })), ...Object.entries(engineeringFilterLabels).filter(([field]) => !field.startsWith('device.')).map(([field, title]) => ({ title, key: field, width: 180, ellipsis: true, render: (_: unknown, row: DeviceDTO) => { const [scope, name] = field.split('.'); const parameters = row.parameters?.[scope as 'kip' | 'zra']; return parameters && row.dataCategory === scope ? String((parameters as Record<string, unknown>)[name] ?? '—') : '—'; } })), { title: 'Изменено', key: 'updatedAt', dataIndex: 'updatedAt', width: 160, sorter: true, render: (value: string) => value ? new Date(value).toLocaleString('ru-RU') : '—' }];
  const visibleColumns = allColumns.filter((column) => columns.includes(String(column.key))).map((column) => ({ ...column, sortOrder: column.key === filters.sort ? (filters.order === 'DESC' ? 'descend' as const : 'ascend' as const) : undefined }));
  const tree = <DeviceTreePanel projectId={projectId} selectedId={typeof deviceId === 'number' ? deviceId : undefined} onOpen={(id) => { open(id); setTreeOpen(false); }} onFilter={(value) => { patch({ deviceType: undefined, noSystem: undefined, systemCode: undefined, facet: undefined, ...value }); setTreeOpen(false); }} />;
  const card = deviceId !== undefined ? <DeviceCard key={`${projectId}:${deviceId}`} projectId={projectId} deviceId={deviceId} readonly={readonly} onClose={close} onCreated={open} /> : null;
  const table = <div className="device-table-panel" ref={panelRef}><div className="table-heading" ref={headingRef}><Typography.Text strong>Позиции <span className="quiet-count">{query.data?.total ?? '…'}</span></Typography.Text><Space><Button ref={viewsButton} onClick={() => setViewsOpen(true)}>Представления</Button><Dropdown trigger={['click']} dropdownRender={() => <div className="column-picker"><Typography.Text strong>Колонки таблицы</Typography.Text>{allColumns.map((column) => <Checkbox key={String(column.key)} checked={columns.includes(String(column.key))} disabled={column.key === 'posDesignation'} onChange={({ target }) => setColumns((current) => target.checked ? [...current, String(column.key)] : current.filter((key) => key !== column.key))}>{column.title as string}</Checkbox>)}</div>}><Button aria-label="Колонки таблицы" icon={<SettingOutlined />} /></Dropdown></Space></div>
    {selected.length > 0 && <div className="selection-bar" ref={selectionRef}><Typography.Text>Выбрано: <strong>{selected.length}</strong></Typography.Text><Space wrap><Button size="small" onClick={() => setSelected([])}>Снять выбор</Button><Button size="small" disabled={readonly || selected.length > 500} onClick={() => setBatch(true)}>Редактировать</Button><Button size="small" icon={<ThunderboltOutlined />} disabled={readonly || selected.length > 500} onClick={() => setAutoOpen(true)}>Назначить сигналы</Button></Space>{selected.length > 500 && <Typography.Text type="warning">Лимит операции: 500 позиций</Typography.Text>}</div>}
    {query.isError ? <QueryError error={query.error} retry={query.refetch} /> : <Table<DeviceDTO> className="devices-table" rowKey="id" loading={query.isPending || query.isFetching} columns={visibleColumns} dataSource={query.data?.items ?? []} size="middle" rowSelection={{ selectedRowKeys: selected, preserveSelectedRowKeys: true, onChange: (keys) => setSelected(keys.map(Number)), columnWidth: 42 }} rowClassName={(row) => row.id === deviceId ? 'active-device-row' : ''} scroll={{ x: visibleColumns.reduce((sum, column) => sum + Number(column.width), 42), y: tableHeight }} pagination={{ current: Number(filters.offset) / Number(filters.limit) + 1, pageSize: Number(filters.limit), total: query.data?.total ?? 0, pageSizeOptions: [50, 100, 200], showSizeChanger: true, showTotal: (total, range) => `${range[0]}–${range[1]} из ${total}`, onChange: (page, limit) => patch({ page: String(page), limit: String(limit) }, false) }} onChange={(_, __, sort, extra) => { if (extra.action === 'sort') { const sorter = Array.isArray(sort) ? sort[0] : sort; patch({ sort: sorter.order ? String(sorter.columnKey) : undefined, order: sorter.order === 'descend' ? 'DESC' : undefined }); } }} locale={{ emptyText: activeFilters ? 'По этим условиям устройства не найдены' : 'Добавьте устройство или импортируйте таблицу' }} />}
  </div>;
  return <div className="devices-page"><div className="devices-title"><div><Typography.Title level={3}>Устройства</Typography.Title><Typography.Text type="secondary">{currentProject?.code} · Общие данные, параметры и назначения</Typography.Text></div><Space wrap><Button icon={<AppstoreOutlined />} onClick={() => setTreeOpen(true)} className={wide ? 'hide' : ''}>Структура</Button><Button aria-label="Экспорт" icon={<DownloadOutlined />} disabled={!engineering.success || (filters.facet !== undefined && !facet.success)} onClick={() => setExportOpen(true)}>Экспорт</Button><Button type="primary" icon={<PlusOutlined />} disabled={readonly} onClick={() => open('new')}>Добавить</Button></Space></div>
    <div className="device-summary"><span className="eyebrow">Сигналы проекта</span>{summary.isError ? <Button size="small" onClick={() => { void summary.refetch(); }}>Повторить сводку</Button> : (['AI', 'AO', 'DI', 'DO'] as const).map((type) => <span key={type}>{type} <strong>{summary.data?.[type] ?? '…'}</strong></span>)}</div>
    <div className="filters-bar"><Input.Search aria-label="Поиск устройств" placeholder="Обозначение, описание, система…" value={search} allowClear onChange={(event) => { setSearch(event.target.value); if (!event.target.value) patch({ q: undefined }); }} onSearch={(value) => patch({ q: value.trim() || undefined })} /><Select aria-label="Фильтр категории" placeholder="Все категории" allowClear value={filters.dataCategory as string | undefined} options={[{ value: 'kip', label: 'КИП' }, { value: 'zra', label: 'ЗРА' }, { value: 'unknown', label: 'Не определена' }]} onChange={(value) => patch({ dataCategory: value })} /><Select aria-label="Фильтр типа" placeholder="Все типы" allowClear showSearch optionFilterProp="label" value={filters.deviceType as string | undefined} options={[...new Set(groups.data?.map((group) => group.deviceType))].map((value) => ({ value, label: value }))} onChange={(value) => patch({ deviceType: value })} /><Button onClick={() => setEngineeringOpen(true)}>Инженерные фильтры{engineering.success && (engineering.data.length || filters.hasSignals !== undefined || filters.hasDocuments !== undefined) ? ` · ${engineering.data.length + Number(filters.hasSignals !== undefined) + Number(filters.hasDocuments !== undefined)}` : ''}</Button><Button icon={<FilterOutlined />} disabled={!activeFilters} onClick={() => { setParams(new URLSearchParams()); }}>Сбросить</Button></div>
    {Boolean(filters.systemCode || filters.noSystem) && <Tag closable onClose={() => patch({ systemCode: undefined, noSystem: undefined })}>Система: {String(filters.systemCode || 'Без системы')}</Tag>}
    {facet.success && <Tag closable onClose={() => patch({ facet: undefined })}>Группа {facet.data.field}: {facet.data.value ?? 'Не заполнено'}</Tag>}
    {engineering.success && engineering.data.map((condition, index) => <Tag key={index} closable onClose={() => patch({ conditions: JSON.stringify(engineering.data.filter((_, i) => i !== index)) })}>{engineeringFilterLabels[condition.field]}: {condition.operator === 'empty' ? 'не заполнено' : `${condition.operator === 'contains' ? 'содержит ' : ''}${condition.value}`}</Tag>)}
    {filters.hasSignals !== undefined && <Tag closable onClose={() => patch({ hasSignals: undefined })}>Сигналы: {filters.hasSignals ? 'есть' : 'нет'}</Tag>}
    {filters.hasDocuments !== undefined && <Tag closable onClose={() => patch({ hasDocuments: undefined })}>Документы: {filters.hasDocuments ? 'есть' : 'нет'}</Tag>}
    <div className="device-workbench">{wide ? <Splitter><Splitter.Panel defaultSize={224} min={180} max="32%" collapsible>{tree}</Splitter.Panel><Splitter.Panel min={340}>{table}</Splitter.Panel>{card && <Splitter.Panel defaultSize={360} min={310} max="48%">{card}</Splitter.Panel>}</Splitter> : table}</div>
    <Drawer title="Структура проекта" open={treeOpen && !wide} width={340} onClose={() => setTreeOpen(false)}>{tree}</Drawer><Drawer title={null} closable={false} open={!!card && !wide} width={Math.min(480, window.innerWidth)} onClose={close} styles={{ body: { padding: 0 } }} destroyOnClose>{!wide && card}</Drawer>
    {engineeringOpen && <EngineeringFilters initial={{ conditions: engineering.success ? engineering.data : [], hasSignals: typeof filters.hasSignals === 'boolean' ? filters.hasSignals : undefined, hasDocuments: typeof filters.hasDocuments === 'boolean' ? filters.hasDocuments : undefined }} onClose={() => setEngineeringOpen(false)} onApply={values => { patch({ conditions: values.conditions.length ? JSON.stringify(values.conditions) : undefined, hasSignals: values.hasSignals === undefined ? undefined : String(values.hasSignals), hasDocuments: values.hasDocuments === undefined ? undefined : String(values.hasDocuments) }); setEngineeringOpen(false); }} />}
    {batch && <BatchEditor projectId={projectId} ids={selected} onClose={() => setBatch(false)} />}
    <Modal open={exportOpen} title="Экспорт проекта" width={860} footer={null} onCancel={() => setExportOpen(false)} destroyOnClose>{exportOpen && <ExportPanel projectId={projectId} initialFilter={exportFilter(filters)} initialSelection={selected} initialMode={selected.length?'selected':'filter'} readonly={readonly}/>}</Modal>
    {viewsOpen && user && <SavedDeviceViewsPanel project={projectId} userId={user.id} storageKey={storageKey}
      archived={currentProject?.status === 'archived'} canShare={currentProject?.role === 'owner' || currentProject?.role === 'editor'}
      current={deviceViewConfiguration(params, columns, defaultSize)} defaultSize={defaultSize}
      onApply={(next, nextColumns) => { setColumns(nextColumns); setParams(next); setSelected([]); closeViews(); }}
      onClose={closeViews} />}
    <Modal open={autoOpen} title={`Автоматическое назначение · ${selected.length} позиций`} okText="Назначить" cancelText="Отмена" confirmLoading={auto.isPending} okButtonProps={{ disabled: !signalCategory }} onCancel={() => { if (!auto.isPending) setAutoOpen(false); }} onOk={() => auto.mutate()}><Alert showIcon type="info" message="Ручные количества и исключения сохраняются." description="Сопоставление выполняется по типу устройства, схеме подключения КИП или категории ЗРА и выбранной категории сигналов." /><Select className="full-width spaced" aria-label="Категория сигналов" placeholder="Категория из справочника" value={signalCategory} loading={catalog.isPending} onChange={setSignalCategory} options={[...new Set(catalog.data?.map((signal) => signal.category).filter((value): value is string => !!value))].map((value) => ({ value, label: value }))} />{catalog.isError && <QueryError error={catalog.error} retry={catalog.refetch} />}</Modal>
  </div>;
}
