import { WiringImpactNotice } from './WiringImpactNotice';
import { wiringPreservationConfirmation } from '../../../../server/src/contracts/wiring';
import type { ChannelUnassign, ChannelUnassignPreview } from '../../../../server/src/contracts/ioPlacement';
import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Descriptions, Form, Input, Modal, Select, Space, Switch, Tag, Typography } from 'antd';
import { Link } from 'react-router-dom';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { channelAssignmentPreviewSchema, type ChannelAssignmentInput, type ChannelAssignmentPreview, type ChannelDto } from '../../../../server/src/contracts/ioPlacement';
import { signalInstanceListSchema } from '../../../../server/src/contracts/signalInstances';
import { projectKey, workspaceError } from '../../workspace/api';
import { Loading, QueryError } from '../../workspace/QueryState';
import { signalInstancesApi } from '../signalInstances/api';
import { ioPlacementApi as api } from './api';
import type { IoGuard } from './useIoGuard';

export function ChannelCard({ project, id, instanceId, readonly, guard, close }: { project: number; id: string; instanceId?: string; readonly: boolean; guard: IoGuard; close: () => void }) {
  const client = useQueryClient();
  const [form] = Form.useForm<ChannelAssignmentInput>();
  const [snapshot, setSnapshot] = useState<ChannelDto>();
  const [search, setSearch] = useState('');
  const [error, setError] = useState<string>();
  const [plan, setPlan] = useState<{ preview: ChannelAssignmentPreview; input: ChannelAssignmentInput; requestKey: string }>();
  const [removeOpen, setRemoveOpen] = useState(false);
  const [wiringConfirmed,setWiringConfirmed]=useState(false),[removeConfirmed,setRemoveConfirmed]=useState(false),[removePlan,setRemovePlan]=useState<ChannelUnassignPreview>();
  const receipt = useRef<{ id: string; stamp: string; key: string;body?:ChannelUnassign } | undefined>(undefined);
  const channel = useQuery({ queryKey: [...projectKey(project), 'io', 'channel', id], queryFn: ({ signal }) => api.channel(project, id, signal) });
  const candidates = useInfiniteQuery({ queryKey: [...projectKey(project), 'io', 'signal-options', search], initialPageParam: 0,
    queryFn: ({ signal, pageParam }) => signalInstancesApi.list(project, signalInstanceListSchema.parse({ q: search, nature: 'physical', limit: 25, offset: pageParam }), signal),
    getNextPageParam: page => page.offset + page.items.length < page.total ? page.offset + page.items.length : undefined, enabled: !readonly });
  const chosenId = Form.useWatch('instanceId', form) as string | undefined;
  const chosen = useQuery({ queryKey: [...projectKey(project), 'signal-instance', chosenId], queryFn: ({ signal }) => signalInstancesApi.get(project, chosenId!, signal), enabled: !!chosenId && !readonly });
  useEffect(() => {
    if (!snapshot && channel.data) {
      setSnapshot(channel.data);
      form.setFieldsValue({ instanceId: instanceId ?? channel.data.assignment?.instanceId, channelId: id, modeKey: channel.data.assignment?.modeKey, address: channel.data.assignment?.address ?? null, pinned: channel.data.assignment?.pinned ?? false });
    }
  }, [channel.data, snapshot, form, instanceId, id]);
  const failure = (value: unknown) => {
    guard.end(); const details = workspaceError(value); setError(details.message);
    if (details.fieldErrors) form.setFields(Object.entries(details.fieldErrors).filter(([name]) => ['instanceId', 'modeKey', 'address', 'pinned'].includes(name)).map(([name, errors]) => ({ name: name as keyof ChannelAssignmentInput, errors })));
  };
  const refresh = async () => { await client.invalidateQueries({ queryKey: projectKey(project) }); };
  const accept = async () => {
    guard.setDirty(false); setPlan(undefined); setError(undefined); setRemoveOpen(false);setRemovePlan(undefined);receipt.current=undefined;setWiringConfirmed(false);setRemoveConfirmed(false);
    await refresh(); const result = await channel.refetch();
    if (result.data) { setSnapshot(result.data); form.setFieldsValue({ instanceId: result.data.assignment?.instanceId, channelId: id, modeKey: result.data.assignment?.modeKey, address: result.data.assignment?.address ?? null, pinned: result.data.assignment?.pinned ?? false }); }
    guard.end();
  };
  const preview = useMutation({ mutationFn: (input: ChannelAssignmentInput) => api.assignmentPreview(project, input),
    onSuccess: (result, input) => { setWiringConfirmed(false);setPlan({ preview: result, input, requestKey: crypto.randomUUID() }); setError(undefined); guard.end(); }, onError: failure });
  const apply = useMutation({ mutationFn: () => api.assign(project, { ...plan!.input, previewToken: plan!.preview.previewToken, requestKey: plan!.requestKey, ...(plan!.preview.wiringImpact?.requiresConfirmation ? { wiringConfirmation:wiringPreservationConfirmation } : {}) }), onSuccess: accept, onError: failure });
  const pin = useMutation({ mutationFn: () => api.pin(project, snapshot!.assignment!.id, { expectedUpdatedAt: snapshot!.assignment!.updatedAt, pinned: !snapshot!.assignment!.pinned }), onSuccess: accept, onError: failure });
  const checkRemove=useMutation({mutationFn:()=>api.unassignPreview(project,snapshot!.assignment!.id,{expectedUpdatedAt:snapshot!.assignment!.updatedAt}),onSuccess:result=>{setRemovePlan(result);setRemoveConfirmed(false);receipt.current={id:result.assignment.id,stamp:result.assignment.updatedAt,key:crypto.randomUUID()};guard.end();},onError:failure});
  const remove = useMutation({ mutationFn: () => {
    const saved=receipt.current!;
    if(!saved.body)saved.body={expectedUpdatedAt:saved.stamp,requestKey:saved.key,confirmation:'ОСВОБОДИТЬ КАНАЛ',previewToken:removePlan!.previewToken,...(removePlan!.wiringImpact?.requiresConfirmation?{wiringConfirmation:wiringPreservationConfirmation}:{})};
    return api.unassign(project,saved.id,saved.body);
  }, onSuccess: accept, onError:value=>{if((value as {response?:{status?:number}}).response?.status===409){if(receipt.current)receipt.current.body=undefined;setRemovePlan(undefined);setRemoveConfirmed(false);}failure(value);} });
  const options = candidates.data?.pages.flatMap(page => page.items) ?? [];
  if (chosen.data && !options.some(row => row.id === chosen.data.id)) options.push(chosen.data);
  const assignment = snapshot?.assignment;
  const startRemove = () => {
    if (!assignment) return;
    if (receipt.current?.id !== assignment.id || receipt.current.stamp !== assignment.updatedAt) receipt.current = { id: assignment.id, stamp: assignment.updatedAt, key: crypto.randomUUID() };
    setRemoveOpen(true); setError(undefined);if(!receipt.current?.body){setRemovePlan(undefined);setRemoveConfirmed(false);guard.begin();checkRemove.mutate();}
  };
  return <Modal open title="Карточка канала I/O" width={800} footer={null} maskClosable={false} onCancel={close} destroyOnClose className="io-editor">
    {channel.isError ? <QueryError error={channel.error} retry={channel.refetch} /> : !snapshot ? <Loading /> : <>
      <Descriptions size="small" column={2} items={[
        { key: 'cabinet', label: 'Шкаф станции', children: snapshot.path.cabinet }, { key: 'controller', label: 'ПЛК', children: snapshot.path.controller },
        { key: 'station', label: 'Станция', children: snapshot.path.station }, { key: 'module', label: 'Модуль / слоты', children: snapshot.path.module + ' / ' + snapshot.path.slotLabels.join(', ') },
        {key:'wiring',label:'Проводка',children:<Link to={'/projects/'+project+'/wiring?wireTab=points&wireChannelId='+snapshot.id}>Контакты канала</Link>},
        { key: 'channel', label: 'Канал', children: snapshot.label }, { key: 'assignment', label: 'Подключение', children: assignment ? <Link to={'/projects/' + project + '/signal-instances/' + assignment.instanceId}>{assignment.designation} · {assignment.engineeringName ?? 'Без имени'}</Link> : 'Свободен' },
        { key: 'address', label: 'Адрес', children: assignment?.address ?? 'Не задан' }, { key: 'pin', label: 'Закрепление', children: assignment?.pinned ? 'Закреплено' : 'Нет' },
      ]} />
      <Typography.Title level={5}>Допустимые режимы</Typography.Title>
      {snapshot.modes.map(mode => <Typography.Paragraph key={mode.key}><Tag>{mode.ioType}</Tag>{mode.key} · {mode.interfaces.kind === 'unknown' ? 'Интерфейсы неизвестны' : mode.interfaces.kind === 'unrestricted' ? 'Интерфейс явно не ограничен' : mode.interfaces.values.join(', ')}</Typography.Paragraph>)}
      {error && <Alert type="error" showIcon message={error} />}
      {readonly ? <Alert type="info" message="Архивный проект доступен только для чтения." /> : <>
        <Form form={form} layout="vertical" disabled={guard.busy} onValuesChange={() => { guard.setDirty(true); setPlan(undefined); setError(undefined); }} onFinish={values => {
          const result = channelAssignmentPreviewSchema.safeParse({ ...values, channelId: id, address: values.address?.trim() || null });
          if (!result.success) { form.setFields(result.error.issues.map(issue => ({ name: String(issue.path[0]) as keyof ChannelAssignmentInput, errors: [issue.message] }))); return; }
          guard.begin(); preview.mutate(result.data);
        }}>
          <Typography.Title level={5}>Назначить или перенести сигнал</Typography.Title>
          <Form.Item name="instanceId" label="Физический сигнал" rules={[{ required: true, message: 'Выберите экземпляр сигнала' }]}><Select showSearch filterOption={false} onSearch={setSearch} loading={candidates.isFetching || chosen.isFetching} dropdownRender={menu => <>{menu}{candidates.hasNextPage && <Button type="link" loading={candidates.isFetchingNextPage} onMouseDown={event => event.preventDefault()} onClick={() => { void candidates.fetchNextPage(); }}>Ещё физические сигналы</Button>}</>} options={options.map(row => ({ value: row.id, label: row.designation + ' · ' + (row.name ?? row.definitionName) + ' · ' + row.ioType + ' · ' + (row.electricalInterface ?? 'Интерфейс неизвестен') }))} /></Form.Item>
          {candidates.isError && <QueryError error={candidates.error} retry={candidates.refetch} />}{chosen.isError && <QueryError error={chosen.error} retry={chosen.refetch} />}
          <div className="io-fields"><Form.Item name="modeKey" label="Режим канала" rules={[{ required: true, message: 'Выберите режим' }]}><Select options={snapshot.modes.map(mode => ({ value: mode.key, label: mode.key + ' · ' + mode.ioType }))} /></Form.Item><Form.Item name="address" label="Адрес"><Input maxLength={255} placeholder="Задаётся явно" /></Form.Item></div>
          <Form.Item name="pinned" label="Закрепить назначение" valuePropName="checked"><Switch /></Form.Item>
          <Space wrap><Button aria-label="Проверить назначение" htmlType="submit" loading={preview.isPending} disabled={guard.busy}>Проверить назначение</Button><Button disabled={guard.busy} onClick={close}>Отмена</Button></Space>
        </Form>
        {plan && <div className="io-preview"><Alert showIcon type={plan.preview.allowed ? 'success' : plan.preview.compatibility.status === 'unknown' ? 'warning' : 'error'} message={plan.preview.compatibility.message} description={<>
          {plan.preview.previous && <p>Прежний канал: {plan.preview.previous.path.controller} / {plan.preview.previous.path.module} / {plan.preview.previous.channelLabel}{plan.preview.previous.pinned ? ' · Закреплено: сначала снимите закрепление в прежнем канале.' : ''}</p>}
          {plan.preview.occupiedBy && plan.preview.occupiedBy.instanceId !== plan.input.instanceId && <p>Канал занят: {plan.preview.occupiedBy.designation} · {plan.preview.occupiedBy.engineeringName ?? 'Без имени'}.</p>}
          {plan.preview.addressConflict && plan.preview.addressConflict.instanceId !== plan.input.instanceId && <p>Адрес занят в этом контроллере.</p>}
          <p>Новый канал: {snapshot.path.controller} / {snapshot.path.module} / {snapshot.label}. Адрес: {plan.input.address ?? 'Не задан'}. Закрепление: {plan.input.pinned ? 'Да' : 'Нет'}. Общее количество сигналов сохранится.</p>
        </>} /><WiringImpactNotice impact={plan.preview.wiringImpact} confirmed={wiringConfirmed} disabled={guard.busy} onChange={setWiringConfirmed}/><Button className="spaced" aria-label="Применить назначение" type="primary" disabled={guard.busy || !plan.preview.allowed || (plan.preview.wiringImpact?.requiresConfirmation&&!wiringConfirmed)} loading={apply.isPending} onClick={() => { guard.begin(); apply.mutate(); }}>Применить назначение</Button></div>}
        {assignment && <Space wrap className="spaced"><Button aria-label={assignment.pinned ? 'Снять закрепление' : 'Закрепить подключение'} disabled={guard.busy || guard.dirty} loading={pin.isPending} onClick={() => { guard.begin(); pin.mutate(); }}>{assignment.pinned ? 'Снять закрепление' : 'Закрепить подключение'}</Button><Button danger disabled={guard.busy || guard.dirty} onClick={startRemove}>Освободить канал</Button></Space>}
      </>}
      <Space className="spaced"><Button disabled={guard.busy || guard.dirty} onClick={() => { setPlan(undefined); setError(undefined); void channel.refetch().then(result => { if (result.data) { setSnapshot(result.data); form.setFieldsValue({ instanceId: result.data.assignment?.instanceId, modeKey: result.data.assignment?.modeKey, address: result.data.assignment?.address ?? null, pinned: result.data.assignment?.pinned ?? false }); } }); }}>Обновить карточку</Button>{readonly && <Button onClick={close}>Закрыть</Button>}</Space>
      <Modal open={removeOpen} title="Освободить канал?" maskClosable={false} okText="Освободить канал" cancelText="Отмена" okButtonProps={{ danger: true, 'aria-label': 'Подтвердить освобождение', disabled: guard.busy||!removePlan||(!receipt.current?.body&&!!removePlan.wiringImpact?.requiresConfirmation&&!removeConfirmed) }} cancelButtonProps={{ disabled: guard.busy }} confirmLoading={remove.isPending} onCancel={() => { if (!guard.busy) setRemoveOpen(false); }} onOk={() => { guard.begin(); remove.mutate(); }}>
        <Typography.Paragraph>Связь с каналом будет удалена. Экземпляр, его параметры и назначенное количество сохранятся. Закреплённую связь можно снять этой явной операцией.</Typography.Paragraph>{checkRemove.isPending?<Loading/>:removePlan&&<WiringImpactNotice impact={removePlan.wiringImpact} confirmed={removeConfirmed} disabled={guard.busy||!!receipt.current?.body} onChange={setRemoveConfirmed}/>}<Button disabled={guard.busy||!!receipt.current?.body} onClick={()=>{setError(undefined);setRemovePlan(undefined);setRemoveConfirmed(false);guard.begin();checkRemove.mutate();}}>Обновить проверку освобождения</Button>{error && <Alert type="error" message={error} />}
      </Modal>
    </>}
  </Modal>;
}
