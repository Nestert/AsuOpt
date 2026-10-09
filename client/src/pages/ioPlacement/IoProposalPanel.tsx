import { WiringImpactNotice } from './WiringImpactNotice';
import { wiringPreservationConfirmation } from '../../../../server/src/contracts/wiring';
import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Checkbox, Form, Input, Modal, Select, Space, Table, Tag, Typography } from 'antd';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { PlacementPath } from '../../../../server/src/contracts/ioPlacement';
import type { IoProposalApply, IoProposalInput, IoProposalPreview, IoProposalResult, IoProposalRow } from '../../../../server/src/contracts/ioProposal';
import { signalInstanceListSchema, signalNatureLabels, type SignalInstanceDto } from '../../../../server/src/contracts/signalInstances';
import { projectKey, workspaceError } from '../../workspace/api';
import { QueryError } from '../../workspace/QueryState';
import { signalInstancesApi } from '../signalInstances/api';
import { ioPlacementApi as api } from './api';
import { EntitySelect } from './EntitySelect';
import { ioPage } from './editorHelpers';
import { ioProposalState, readProposalRequest, saveProposalRequest, forgetProposalRequest } from './ioProposalState';
import { proposalScopeSpec, scopePatch } from './scopedUrlState';
import type { IoGuard } from './useIoGuard';
type Plan = { input: IoProposalInput; preview: IoProposalPreview; requestKey: string };
const types = ['AI', 'AO', 'DI', 'DO'] as const;
const pathText = (path: PlacementPath) => `${path.cabinet} / ${path.controller} / ${path.station} / ${path.module} / слоты ${path.slotLabels.join(', ')}`;
export function IoProposalPanel({ project, readonly, url, patch, guard, close }: { project: number; readonly: boolean; url: URLSearchParams; patch: (changes: Record<string, string | undefined>, resetPage?: boolean) => void; guard: IoGuard; close: () => void }) {
  const state = ioProposalState(url, project), saved = readProposalRequest(project, url.get('ioProposalRequest'));
  const controllerId = saved.body?.controllerId ?? (state.valid ? state.controllerId : undefined), selected = saved.body?.instanceIds ?? state.instanceIds, allowPartial = saved.body?.allowPartial ?? state.allowPartial;
  const page = ioPage(url.get('ioProposalPage')), parsedPicker = signalInstanceListSchema.safeParse({ q: url.get('ioProposalQ') ?? '', nature: url.get('ioProposalNature') ?? 'physical', ioType: url.get('ioProposalType') ?? undefined, limit: 25, offset: (page - 1) * 25 });
  const client = useQueryClient(), [plan, setPlan] = useState<Plan>(), [result, setResult] = useState<IoProposalResult>(), [failure, setFailure] = useState<unknown>();
  const [wiringConfirmed,setWiringConfirmed]=useState(false);
  const requestInUrl = useRef(url.get('ioProposalRequest')); requestInUrl.current = url.get('ioProposalRequest');
  const completedRequest = useRef<{ key: string; observed: boolean } | undefined>(undefined);
  useEffect(() => { const completed = completedRequest.current; if (!completed) return; if (url.get('ioProposalRequest') === completed.key) completed.observed = true; else if (completed.observed) { forgetProposalRequest(project, completed.key); completedRequest.current = undefined; } }, [project, url]);
  const mounted = useRef(true), pending = useRef<'preview' | 'apply' | undefined>(undefined), abort = useRef<AbortController | null>(null), end = useRef(guard.end); end.current = guard.end;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; abort.current?.abort(); if (pending.current) end.current(); }; }, []);
  const picker = useQuery({ queryKey: [...projectKey(project), 'io', 'proposal-instances', parsedPicker.success ? parsedPicker.data : null], queryFn: ({ signal }) => { if (!parsedPicker.success) throw new Error('Некорректный фильтр сигналов'); return signalInstancesApi.list(project, parsedPicker.data, signal); }, enabled: parsedPicker.success && state.valid && !saved.issue });
  const locked = guard.busy || !!saved.body || !!saved.issue || !state.valid;
  const change = (values: Record<string, string | undefined>) => {
    if (pending.current || saved.body) return;
    try { const changes = scopePatch(url, project, proposalScopeSpec, values); setPlan(undefined); setResult(undefined); setFailure(undefined); guard.complete(() => patch(changes, false)); }
    catch (error) { setFailure(error); }
  };
  const reset = () => { if (pending.current) return; setPlan(undefined); setResult(undefined); setFailure(undefined); guard.complete(() => patch({ ioProposalScope: undefined, ioProposalController: undefined, ioProposalIds: undefined, ioProposalPartial: undefined, ioProposalRequest: undefined, ioProposalQ: undefined, ioProposalType: undefined, ioProposalNature: undefined, ioProposalPage: undefined }, false)); };
  const preview = async () => {
    if (pending.current || saved.body || saved.issue || !state.valid || !state.input.success) return;
    const controller = new AbortController(); abort.current = controller; pending.current = 'preview'; guard.setDirty(false); guard.begin(); setFailure(undefined); setResult(undefined); setPlan(undefined); setWiringConfirmed(false);
    try { const value = await api.proposalPreview(project, state.input.data, controller.signal); if (!mounted.current || controller.signal.aborted) return; setPlan({ input: state.input.data, preview: value, requestKey: crypto.randomUUID() }); guard.setDirty(true); }
    catch (error) { if (mounted.current && !controller.signal.aborted) setFailure(error); }
    finally { if (mounted.current && abort.current === controller) { abort.current = null; pending.current = undefined; guard.end(); } }
  };
  const apply = async () => {
    if (pending.current || saved.issue) return;
    const body: IoProposalApply | undefined = saved.body ?? (plan && plan.preview.allowed && !readonly && (!plan.preview.wiringImpact?.requiresConfirmation || wiringConfirmed) ? { ...plan.input, previewToken: plan.preview.previewToken, requestKey: plan.requestKey, ...(plan.preview.wiringImpact?.requiresConfirmation ? { wiringConfirmation:wiringPreservationConfirmation } : {}) } : undefined);
    if (!body) return;
    try { saveProposalRequest(project, body); } catch (error) { setFailure(error); return; }
    // Persist and address the exact request before sending. Reload recovers the
    // same receipt even if the server commits while the response is lost.
    guard.complete(() => patch({ ioProposalRequest: body.requestKey }, false)); guard.setDirty(true); guard.begin(); pending.current = 'apply'; setFailure(undefined);
    try {
      const value = await api.proposalApply(project, body); if (!mounted.current) return;
      completedRequest.current = { key: body.requestKey, observed: requestInUrl.current === body.requestKey };
      await client.invalidateQueries({ queryKey: projectKey(project) }); if (!mounted.current) return;
      setResult(value); setPlan(undefined);
      guard.complete(() => patch({ ioProposalRequest: undefined }, false));
    } catch (error) {
      if (!mounted.current) return;
      setFailure(error);
      const status = (error as { response?: { status?: number } }).response?.status;
      // Authentication/rate-limit errors do not establish whether an earlier
      // attempt committed. Keep its exact request for a later authenticated retry.
      if (status === 409) {
        completedRequest.current = { key: body.requestKey, observed: requestInUrl.current === body.requestKey }; setPlan(undefined);
        guard.complete(() => patch({ ioProposalRequest: undefined }, false));
      }
    } finally { if (mounted.current) { pending.current = undefined; guard.end(); } }
  };
  const ready = state.valid && state.input.success && !saved.body && !saved.issue;
  return <Modal open title="Автоподбор свободных каналов" width={1100} className="io-editor" footer={null} maskClosable={false} onCancel={() => guard.leave(close)}>
    <div className="io-stack"><Typography.Paragraph>Выберите контроллер и экземпляры. Существующие подключения сохранятся, новые используют только совместимые свободные каналы. Адреса задаются отдельно. Изменение выбора требует новой проверки.</Typography.Paragraph>
      {readonly && <Alert type="info" showIcon message="Архив: доступен предпросмотр, новые подключения запрещены." />}
      {(!state.valid || saved.issue || !parsedPicker.success) && <Alert type="error" showIcon message={saved.issue ?? state.issue ?? 'Некорректные параметры подбора в URL'} action={<Button disabled={guard.busy} onClick={reset}>Сбросить параметры подбора</Button>} />}
      {state.stored && state.valid && <Alert type="info" message="Большая область сохранена в этой вкладке" description="Перезагрузка сохранит полный выбор. Для переноса в другой браузер задайте область заново." />}
      {saved.body && <Alert type="warning" showIcon message="Запрос применения ещё не подтверждён" description="Восстановите результат тем же запросом. Принятые подключения не будут созданы повторно; до получения результата выбор заблокирован." />}
      <Form layout="vertical"><Form.Item label="Контроллер для подбора"><EntitySelect project={project} kind="controller" value={controllerId} label="Контроллер для подбора" disabled={locked} onChange={value => change({ ioProposalController: value })} /></Form.Item>
        <Checkbox disabled={locked} checked={allowPartial} onChange={event => change({ ioProposalPartial: event.target.checked ? '1' : undefined })}>Разрешить частичное применение: неподобранные экземпляры останутся без изменения</Checkbox>
      </Form>
      <Space wrap><Input.Search aria-label="Поиск сигналов для подбора" key={url.get('ioProposalQ') ?? ''} defaultValue={url.get('ioProposalQ') ?? ''} disabled={locked} maxLength={255} allowClear onSearch={value => change({ ioProposalQ: value || undefined, ioProposalPage: undefined })} />
        <Select aria-label="Тип сигналов для подбора" value={parsedPicker.success ? parsedPicker.data.ioType : undefined} allowClear placeholder="Все типы I/O" disabled={locked} options={types.map(value => ({ value, label: value }))} onChange={value => change({ ioProposalType: value, ioProposalPage: undefined })} />
        <Select aria-label="Природа сигналов для подбора" value={parsedPicker.success ? parsedPicker.data.nature : undefined} disabled={locked} options={Object.entries(signalNatureLabels).map(([value, label]) => ({ value, label }))} onChange={value => change({ ioProposalNature: value, ioProposalPage: undefined })} />
        <Typography.Text>Выбрано экземпляров: {selected.length} / 500</Typography.Text><Button disabled={locked || !selected.length} onClick={() => change({ ioProposalIds: undefined })}>Очистить выбор сигналов</Button>
      </Space>
      {picker.isError ? <QueryError error={picker.error} retry={picker.refetch} /> : <Table<SignalInstanceDto> size="small" rowKey="id" loading={picker.isFetching} dataSource={picker.data?.items ?? []} scroll={{ x: 800 }} locale={{ emptyText: 'Экземпляры не найдены. Детализируйте сигналы или измените фильтр.' }} pagination={{ current: page, total: picker.data?.total ?? 0, pageSize: 25, showSizeChanger: false, disabled: locked, onChange: value => change({ ioProposalPage: String(value) }) }} rowSelection={{ selectedRowKeys: selected, preserveSelectedRowKeys: true, hideSelectAll: selected.length + (picker.data?.items.filter(row => !selected.includes(row.id)).length ?? 0) > 500, getCheckboxProps: row => ({ disabled: locked || (!selected.includes(row.id) && selected.length >= 500) }), onChange: keys => change({ ioProposalIds: keys.join(',') || undefined }) }} columns={[
        { title: 'Устройство', dataIndex: 'designation' }, { title: 'Имя / определение', render: (_, row) => row.name ?? row.definitionName }, { title: 'I/O', dataIndex: 'ioType' }, { title: 'Природа', render: (_, row) => signalNatureLabels[row.nature] }, { title: 'Интерфейс', render: (_, row) => row.electricalInterface ?? 'Не задан' },
      ]} />}
      {!saved.body && !ready && state.valid && <Alert type="info" message="Выберите контроллер и хотя бы один экземпляр сигнала" />}
      {failure !== undefined && <Alert type="error" showIcon message={workspaceError(failure).message} />}
      <Space wrap><Button aria-label="Проверить автоподбор" disabled={guard.busy || !ready || !parsedPicker.success} loading={pending.current === 'preview'} onClick={() => { void preview(); }}>Проверить автоподбор</Button><Button disabled={guard.busy} onClick={() => guard.leave(close)}>Закрыть подбор</Button></Space>
      {plan && <div className="io-stack io-preview"><Typography.Title level={5}>Предложение: {plan.preview.controllerName}</Typography.Title>
        <Space wrap><Tag>Новых подключений: {plan.preview.proposed}</Tag><Tag>Сохранено подключений: {plan.preview.preserved}</Tag><Tag>Без подбора: {plan.preview.unplaced}</Tag></Space>
        <Alert type={plan.preview.allowed ? 'success' : 'warning'} showIcon message={plan.preview.allowed ? (plan.input.allowPartial && plan.preview.unplaced ? 'Разрешено частичное применение' : 'Предложение можно применить') : 'Применение заблокировано'} description={plan.preview.allowed ? 'Перед записью сервер заново проверит все данные. Канонические количества сигналов сохранятся.' : 'Проверьте причины в таблице и резерв. Частичное применение требует явного разрешения и новой проверки.'} />
        <WiringImpactNotice impact={plan.preview.wiringImpact} confirmed={wiringConfirmed} disabled={guard.busy||!!saved.body||readonly} onChange={setWiringConfirmed}/>
        <Typography.Title level={5}>Защита резерва</Typography.Title>
        {plan.preview.reserve.required === null ? <Alert type="info" message="Требуемый резерв не задан" /> : <><Typography.Text>Требуется: {types.map(type => `${type} ${plan.preview.reserve.required![type]}`).join(' · ')}</Typography.Text><Typography.Text>До подбора: {plan.preview.reserve.before.canMeetAll ? 'Достаточно совместно' : 'Недостаточно совместно'}. После подбора: {plan.preview.reserve.after.canMeetAll ? 'Достаточно совместно' : 'Недостаточно совместно'}.</Typography.Text></>}
        <Table<IoProposalRow> size="small" rowKey={row => row.instance.id} dataSource={plan.preview.rows} scroll={{ x: 1000 }} pagination={{ pageSize: 25, showSizeChanger: false, disabled: guard.busy }} columns={[
          { title: 'Экземпляр', width: 200, render: (_, row) => <div className="io-path">{row.instance.designation} · {row.instance.name ?? row.instance.definitionName}<br />{row.instance.ioType} · {signalNatureLabels[row.instance.nature]}</div> },
          { title: 'Прежнее подключение', width: 260, render: (_, row) => row.previous ? <div className="io-path">{pathText(row.previous.path)} / {row.previous.channelLabel}<br />Адрес: {row.previous.address ?? 'Не задан'} · {row.previous.pinned ? 'Закреплено' : 'Не закреплено'}</div> : 'Нет' },
          { title: 'Предложение', width: 260, render: (_, row) => row.proposed ? <div className="io-path">{pathText(row.proposed.path)} / {row.proposed.channelLabel}<br />Режим: {row.proposed.modeKey} · Адрес: не задан</div> : row.status === 'preserved' ? 'Сохранить прежнее' : 'Без нового подключения' },
          { title: 'Причина', render: (_, row) => <div className="io-path"><Tag color={row.status === 'proposed' ? 'green' : row.status === 'preserved' ? 'blue' : 'orange'}>{row.status === 'proposed' ? 'Подобрано' : row.status === 'preserved' ? 'Сохранено' : 'Не подобрано'}</Tag>{row.reason.message}</div> },
        ]} />
        {plan.preview.reserve.protectedChannels.length > 0 && <Typography.Text>Защищено каналов резерва: {plan.preview.reserve.protectedChannels.length}. Один канал с несколькими режимами учитывается один раз.</Typography.Text>}
        {plan.preview.assumptions.map((text, index) => <Typography.Paragraph type="secondary" key={index}>{text}</Typography.Paragraph>)}
      </div>}
      {(plan || saved.body) && <Button aria-label={saved.body ? 'Восстановить результат подбора' : 'Применить автоподбор'} type="primary" loading={pending.current === 'apply'} disabled={guard.busy || (!saved.body && (readonly || !plan?.preview.allowed || (plan.preview.wiringImpact?.requiresConfirmation&&!wiringConfirmed)))} onClick={() => { void apply(); }}>{saved.body ? 'Восстановить результат подбора' : 'Применить автоподбор'}</Button>}
      {result && <Alert type="success" showIcon message={`Применено подключений: ${result.assignments.length}. Сохранено: ${result.preserved}. Без подбора: ${result.unplaced}.`} description={<Space direction="vertical">{result.assignments.map(row => <Link key={row.id} to={`/projects/${project}/io/${row.channelId}`}>{row.designation} · {row.engineeringName ?? 'Без имени'} → {row.path.controller} / {row.path.module} / {row.channelLabel}</Link>)}</Space>} />}
    </div>
  </Modal>;
}
