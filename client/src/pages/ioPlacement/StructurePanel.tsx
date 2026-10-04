import { Alert, Button, Input, Select, Space, Table } from 'antd';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ioListSchema, controllerCreateSchema, type IoEntityKind, type CabinetDto, type ControllerDto, type StationDto, type ModuleDto } from '../../../../server/src/contracts/ioPlacement';
import { projectKey } from '../../workspace/api';
import { QueryError, Loading } from '../../workspace/QueryState';
import { ioPlacementApi as api } from './api';
import { EntitySelect } from './EntitySelect';
import { StructureEditor, structureLabels } from './StructureEditor';
import { ReserveEditor } from './ReserveEditor';
import { ModuleInstallEditor } from './ModuleInstallEditor';
import { ioPage } from './editorHelpers';
import type { IoGuard } from './useIoGuard';
const parentKind = { controller: 'cabinet', station: 'controller', module: 'station' } as const;
const parentField = { controller: 'cabinetId', station: 'controllerId', module: 'stationId' } as const;
export function StructurePanel({ project, readonly, url, patch, guard }: { project: number; readonly: boolean; url: URLSearchParams; patch: (changes: Record<string, string | undefined>, resetPage?: boolean) => void; guard: IoGuard }) {
  const kind = (['cabinet', 'controller', 'station', 'module'].includes(url.get('kind') ?? '') ? url.get('kind') : 'cabinet') as IoEntityKind;
  const page = ioPage(url.get('structurePage')), parent = kind !== 'cabinet' ? url.get(parentField[kind]) ?? undefined : undefined;
  const parsed = ioListSchema.safeParse({ q: url.get('structureQ') ?? '', limit: 25, offset: (page - 1) * 25 }), valid = parsed.success && (!parent || controllerCreateSchema.shape.cabinetId.safeParse(parent).success);
  const params = parsed.success ? parsed.data : ioListSchema.parse({});
  const list = useQuery({ queryKey: [...projectKey(project), 'io', 'structure-list', kind, parent, params], queryFn: ({ signal }) => api.list(project, kind, { ...params, ...(kind !== 'cabinet' && parent ? { [parentField[kind]]: parent } : {}) }, signal), enabled: valid });
  const rawId = url.get('entityId'), id = rawId && controllerCreateSchema.shape.cabinetId.safeParse(rawId).success ? rawId : undefined, create = url.get('create') === '1';
  const reserveId = url.get('reserveId') ?? undefined;
  const reserve = useQuery({ queryKey: [...projectKey(project), 'io', 'controller', reserveId], queryFn: ({ signal }) => api.get(project, 'controller', reserveId!, signal), enabled: !!reserveId });
  const close = () => patch({ entityId: undefined, create: undefined, reserveId: undefined });
  const openReserve = (id: string) => guard.leave(() => patch({ entityId: undefined, reserveId: id }));
  return <div className="io-stack"><Space wrap><Select aria-label="Вид оборудования I/O" value={kind} options={Object.entries(structureLabels).map(([value, label]) => ({ value, label }))} onChange={kind => patch({ kind, cabinetId: undefined, controllerId: undefined, stationId: undefined, structurePage: undefined, entityId: undefined, create: undefined, reserveId: undefined })} />
    {kind !== 'cabinet' && <div className="io-parent-filter"><EntitySelect project={project} kind={parentKind[kind]} label="Родитель оборудования" value={parent} onChange={value => patch({ [parentField[kind]]: value, structurePage: undefined })} /></div>}<Input.Search aria-label="Поиск оборудования I/O" key={params.q} defaultValue={params.q} maxLength={255} placeholder="Имя оборудования" onSearch={q => patch({ structureQ: q || undefined, structurePage: undefined })} allowClear />
    <Button type="primary" disabled={readonly || guard.busy || guard.dirty } onClick={() => patch({ create: '1', entityId: undefined, reserveId: undefined })}>{kind === 'module' ? 'Установить модуль' : 'Создать · ' + structureLabels[kind]}</Button>
  </Space>{!valid || rawId && !id ? <Alert type="error" message="Некорректные параметры структуры в URL" /> : list.isError ? <QueryError error={list.error} retry={list.refetch} /> : <Table<CabinetDto | ControllerDto | StationDto | ModuleDto> rowKey="id" loading={list.isPending || list.isFetching} dataSource={list.data?.items ?? []} scroll={{ x: 700 }} pagination={{ current: page, pageSize: 25, total: list.data?.total ?? 0, showSizeChanger: false, onChange: page => patch({ structurePage: String(page) }, false) }} locale={{ emptyText: 'Оборудование I/O не найдено' }} columns={[
    { title: 'Имя', render: (_, row) => <Button type="link" onClick={() => patch({ entityId: row.id, create: undefined, reserveId: undefined })}>{row.name}</Button> },
    { title: 'Модель / расположение', render: (_, row) => 'model' in row ? row.model ?? '—' : 'location' in row ? row.location ?? '—' : row.configuration.name },
    { title: 'Состав', render: (_, row) => 'controllers' in row ? `ПЛК: ${row.controllers} · Станций: ${row.stations}` : 'slots' in row ? `Слотов: ${row.slots} · Модулей: ${row.modules}` : 'channels' in row ? `Каналов: ${row.channels} · Занято: ${row.occupiedChannels}` : `Станций: ${row.stations}` },
    { title: 'Каналы', render: (_, row) => <Link to={'/projects/' + project + '/io?tab=channels&' + ({ cabinet: 'cabinetId', controller: 'controllerId', station: 'stationId', module: 'moduleId' }[kind]) + '=' + row.id}>Каналы объекта</Link> },
  ]} />}
    {reserveId ? reserve.isError ? <QueryError error={reserve.error} retry={reserve.refetch} /> : !reserve.data ? <Loading /> : readonly ? <Alert type="info" message="Резерв архива доступен в сводке" action={<Button onClick={close}>Закрыть</Button>} /> : <ReserveEditor key={reserveId} project={project} controller={reserve.data} guard={guard} close={close} /> : create && kind === 'module' && !readonly ? <ModuleInstallEditor project={project} stationId={parent} guard={guard} close={close} /> : (id || create) && (kind !== 'module' || id) ? <StructureEditor key={kind + ':' + (id ?? 'new')} project={project} kind={kind} id={id} parentId={parent} readonly={readonly} guard={guard} close={close} reserve={openReserve} /> : null}
  </div>;
}
