import { useEffect, useRef, useState,type ReactNode } from 'react';
import { Alert, Button, Checkbox, Form, Input, Modal, Radio, Select, Space, Spin, Table, Tag, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import type { ioExportSchema } from '../../../server/src/contracts/ioPlacement';
import { exportFilterSchema, exportScopeSchema, type ExportFilter, type ExportScope } from '../../../server/src/contracts/exports';
import { projectKey, workspaceApi, workspaceError, type DeviceDTO } from '../workspace/api';
import { QueryError } from '../workspace/QueryState';
import EngineeringFilters from '../pages/devices/EngineeringFilters';
import { saveDownload } from '../pages/documents/api';
import { ioPage } from '../pages/ioPlacement/editorHelpers';
import { readScopeUrl,scopePatch,type ScopeSpec } from '../pages/ioPlacement/scopedUrlState';
import type { IoGuard } from '../pages/ioPlacement/useIoGuard';

import '../pages/ioPlacement/ioPlacement.css';
export interface DeviceExportPreview {project:{id:number;name:string;code:string};devices:number}
export interface DeviceScopeExportConfig<T extends DeviceExportPreview> {
 prefix:string;namespace:string;scopeSpec:ScopeSpec;schema:Pick<typeof ioExportSchema,'safeParse'>;strictAddress?:boolean;
 title:string;noun:string;fileLabel:string;downloadLabel:string;intro:string;
 summary:(preview:T)=>ReactNode;notice:(mode:ExportScope['mode'])=>{message:string;description:string};
 preview:(project:number,input:{scope:ExportScope},signal:AbortSignal)=>Promise<T>;
 download:(project:number,input:{scope:ExportScope},signal:AbortSignal)=>Promise<{blob:Blob;filename:string}>;
}
export interface DeviceScopeExportProps {project:number;url:URLSearchParams;patch:(changes:Record<string,string|undefined>,resetPage?:boolean)=>void;guard:IoGuard;close:()=>void}
export function deviceExportState<T extends DeviceExportPreview>(raw:URLSearchParams,project:number,config:DeviceScopeExportConfig<T>) {
  const restored = readScopeUrl(raw, project, config.scopeSpec), url = restored.url;
  const mode = url.get(config.prefix+'Mode') ?? 'all';
  let rawFilter: unknown = {};
  try { rawFilter = JSON.parse(url.get(config.prefix+'Filter') ?? '{}'); } catch { rawFilter = null; }
  const filter = exportFilterSchema.safeParse(rawFilter);
  const rawIds = url.get(config.prefix+'Ids') ?? '', selected = rawIds ? rawIds.split(',').map(Number) : [];
  const ids = exportScopeSchema.safeParse({ mode: 'selected', deviceIds: selected });
  const valid = !(config.strictAddress&&[...config.scopeSpec.keys,config.scopeSpec.token,config.prefix+'Q',config.prefix+'Page'].some(key=>raw.getAll(key).length>1)) && !restored.issue && ['all', 'filter', 'selected'].includes(mode) && filter.success && (!rawIds || ids.success);
  const scope = mode === 'all' ? { mode } : mode === 'filter' ? { mode, filter: filter.success ? filter.data : {} } : { mode, deviceIds: selected };
  return { stored: restored.stored, issue: restored.issue, mode: mode as ExportScope['mode'], filter: filter.success ? filter.data : exportFilterSchema.parse({}), selected, valid, input: config.schema.safeParse({ scope }) };
}

export function DeviceScopeExport<T extends DeviceExportPreview>({project,url,patch,guard,close,config}:DeviceScopeExportProps&{config:DeviceScopeExportConfig<T>}) {
  const state=deviceExportState(url,project,config),page=ioPage(url.get(config.prefix+'Page')),search=url.get(config.prefix+'Q')??'';
  const [engineering, setEngineering] = useState(false), [failure, setFailure] = useState<unknown>(), [done, setDone] = useState<string>();
  const controller = useRef<AbortController | null>(null), end = useRef(guard.end); end.current = guard.end;
  useEffect(() => () => { if (controller.current) { controller.current.abort(); end.current(); } }, []);
  const preview = useQuery({ queryKey: [...projectKey(project), config.namespace, 'export-preview', state.input.success ? state.input.data : null],
    queryFn: ({ signal }) => { if (!state.input.success) throw new Error('Выберите область'); return config.preview(project, state.input.data, signal); }, enabled: state.valid && state.input.success });
  const picker = useQuery({ queryKey: [...projectKey(project), config.namespace, 'export-devices', search, page],
    queryFn: ({ signal }) => workspaceApi.list(project, { q: search, limit: 25, offset: (page - 1) * 25 }, signal), enabled: state.valid && state.mode === 'selected' });
  const change = (values: Record<string, string | undefined>) => { try { const changes = scopePatch(url, project, config.scopeSpec, values); setFailure(undefined); setDone(undefined); patch(changes, false); } catch (error) { setFailure(error); } };
  const reset = () => { setFailure(undefined); setDone(undefined); patch(Object.fromEntries(['Scope','Mode','Filter','Ids','Q','Page'].map(key=>[config.prefix+key,undefined])),false); };
  const filter = (values: Partial<ExportFilter>) => change({ [config.prefix+'Filter']: JSON.stringify({ ...state.filter, ...values }) });
  const cancel = () => { controller.current?.abort(); controller.current = null; guard.end(); };
  const download = async () => {
    if (!state.valid || !state.input.success || guard.busy) return;
    const abort = new AbortController(); controller.current = abort; guard.begin(); setFailure(undefined); setDone(undefined);
    try { const result = await config.download(project, state.input.data, abort.signal); if (!abort.signal.aborted) { saveDownload(result.blob, result.filename); setDone(result.filename); } }
    catch (error) { if (!abort.signal.aborted) setFailure(error); }
    finally { if (controller.current === abort) { controller.current = null; guard.end(); } }
  };
  const allowed = state.valid && state.input.success && preview.isSuccess && !preview.isFetching && (state.mode === 'all' || preview.data.devices > 0);
  return <Modal open title={config.title} width={900} className="io-editor" footer={null} maskClosable={false} onCancel={() => guard.leave(close)}>
    <div className="io-stack"><Typography.Paragraph>{config.intro}</Typography.Paragraph>
      {!state.valid && <Alert type="error" showIcon message={state.issue ?? "Некорректные параметры экспорта в URL"} action={<Button disabled={guard.busy} onClick={reset}>Сбросить область экспорта</Button>} />}
      {state.stored && state.valid && <Alert type="info" message="Большая область сохранена в этой вкладке" description="Перезагрузка сохранит полный выбор. Для переноса в другой браузер задайте область заново." />}
      <Form layout="vertical" disabled={guard.busy || !state.valid}>
        <Form.Item label={'Область '+config.noun}><Radio.Group value={state.mode} onChange={event => change({ [config.prefix+'Mode']: event.target.value })} options={[{ value: 'all', label: 'Весь проект' }, { value: 'filter', label: 'Фильтр устройств' }, { value: 'selected', label: 'Выбранные устройства' }]} /></Form.Item>
        {state.mode === 'filter' && <><div className="io-fields">
          <Form.Item label="Поиск устройств"><Input.Search aria-label={'Поиск устройств для '+config.noun} key={state.filter.q} defaultValue={state.filter.q} maxLength={255} allowClear onSearch={q => filter({ q: q || undefined })} /></Form.Item>
          <Form.Item label="Категория"><Select aria-label={'Категория '+config.noun} allowClear value={state.filter.dataCategory} onChange={dataCategory => filter({ dataCategory })} options={[{ value: 'kip', label: 'КИП' }, { value: 'zra', label: 'ЗРА' }, { value: 'unknown', label: 'Не определена' }]} /></Form.Item>
          <Form.Item label="Тип устройства"><Input.Search aria-label={'Тип устройств для '+config.noun} key={state.filter.deviceType} defaultValue={state.filter.deviceType} maxLength={255} allowClear onSearch={deviceType => filter({ deviceType: deviceType || undefined })} /></Form.Item>
          <Form.Item label="Код системы"><Input.Search aria-label={'Система устройств для '+config.noun} key={state.filter.systemCode} defaultValue={state.filter.systemCode} disabled={guard.busy || state.filter.noSystem} maxLength={255} allowClear onSearch={systemCode => filter({ systemCode: systemCode || undefined })} /></Form.Item>
        </div><Checkbox disabled={guard.busy} checked={state.filter.noSystem} onChange={event => filter({ noSystem: event.target.checked, systemCode: undefined })}>Без системы</Checkbox><Button disabled={guard.busy} onClick={() => setEngineering(true)}>Инженерные условия экспорта</Button>{state.filter.facet && <Tag closable onClose={() => filter({ facet: undefined })}>Группа: {state.filter.facet.field} · {state.filter.facet.value ?? 'Не заполнено'}</Tag>}</>}
      </Form>
      {state.mode === 'selected' && <><Space wrap><Input.Search aria-label="Поиск выбранных устройств" key={search} defaultValue={search} maxLength={255} allowClear disabled={guard.busy} onSearch={q => change({ [config.prefix+'Q']: q || undefined, [config.prefix+'Page']: undefined })} /><Typography.Text>Выбрано устройств: {state.selected.length}</Typography.Text><Button disabled={guard.busy || !state.selected.length} onClick={() => change({ [config.prefix+'Ids']: undefined })}>Очистить выбор устройств</Button></Space>
        {picker.isError ? <QueryError error={picker.error} retry={picker.refetch} /> : <Table<DeviceDTO> size="small" rowKey="id" loading={picker.isPending || picker.isFetching} dataSource={picker.data?.items ?? []} scroll={{ x: 620 }} pagination={{ current: page, pageSize: 25, total: picker.data?.total ?? 0, showSizeChanger: false, disabled: guard.busy, onChange: value => change({ [config.prefix+'Page']: String(value) }) }} rowSelection={{ hideSelectAll: state.selected.length + (picker.data?.items.filter(row => !state.selected.includes(row.id)).length ?? 0) > 10000, preserveSelectedRowKeys: true, selectedRowKeys: state.selected, onChange: keys => change({ [config.prefix+'Ids']: keys.join(',') || undefined }), getCheckboxProps: row => ({ disabled: guard.busy || (!state.selected.includes(row.id) && state.selected.length >= 10000) }) }} columns={[{ title: 'Обозначение', dataIndex: 'posDesignation' }, { title: 'Тип', dataIndex: 'deviceType' }, { title: 'Описание', dataIndex: 'description' }]} />}
      </>}
      <Typography.Title level={5}>Сводка области</Typography.Title>
      {!state.valid ? null : !state.input.success ? <Alert type="info" message="Выберите хотя бы одно устройство" /> : preview.isPending ? <Spin aria-label={'Подготовка области '+config.noun} /> : preview.isError ? <QueryError error={preview.error} retry={preview.refetch} /> : <><Typography.Text>{preview.data.project.code} · {preview.data.project.name}</Typography.Text><Space wrap>{config.summary(preview.data)}</Space>{!preview.data.devices && state.mode !== 'all' && <Alert type="info" message="В выбранной области нет устройств" />}</>}
      <Alert type="info" showIcon {...config.notice(state.mode)} />
      {failure !== undefined && <Alert type="error" showIcon message={workspaceError(failure).message} />}{done && <Alert type="success" showIcon message={'Файл подготовлен: ' + done} />}
      <Space wrap><Button aria-label={config.downloadLabel} type="primary" loading={!!controller.current} disabled={guard.busy || !allowed} onClick={() => { void download(); }}>Скачать {config.fileLabel}</Button><Button disabled={guard.busy || !state.valid || !state.input.success} loading={preview.isFetching} onClick={() => { void preview.refetch(); }}>Обновить область</Button>{controller.current && <Button onClick={cancel}>Отменить скачивание {config.noun}</Button>}<Button disabled={guard.busy} onClick={() => guard.leave(close)}>Закрыть экспорт</Button></Space>
    </div>
    {engineering && <EngineeringFilters initial={{ conditions: state.filter.conditions ?? [], hasSignals: state.filter.hasSignals, hasDocuments: state.filter.hasDocuments }} onClose={() => setEngineering(false)} onApply={values => { filter(values); setEngineering(false); }} />}
  </Modal>;
}
