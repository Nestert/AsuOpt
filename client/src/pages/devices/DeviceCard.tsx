import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, App, Button, ConfigProvider, Form, Input, InputNumber, Popconfirm, Select, Tabs, Tag, Typography } from 'antd';
import { CloseOutlined, EditOutlined, SaveOutlined } from '@ant-design/icons';
import { Link, useBlocker, useLocation } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createDeviceSchema, updateDeviceSchema, deviceShape, kipShape, zraShape, deviceLabels, kipLabels, zraLabels } from '../../../../server/src/contracts/devices';
import { projectKey, workspaceApi, workspaceError, type DeviceDetail, type CreateDeviceInput, type UpdateDeviceInput, type DataCategory } from '../../workspace/api';
import { Loading, QueryError } from '../../workspace/QueryState';
import DeviceSignals from './DeviceSignals';
import TemplateBinding from '../typical/TemplateBinding';
import DeviceHistory from './DeviceHistory';
import DeviceDocuments from './DeviceDocuments';
import type { StageDocumentFields } from './DocumentFieldAssistant';
import ParentDeviceSelect, { ParentDeviceLabel } from './ParentDeviceSelect';
const numericFields = new Set(['parentDeviceReferenceId', 'controlPoints', 'fittingsCount']);
const multilineFields = new Set(['description', 'note', 'environmentCharacteristics', 'signalPurpose', 'completeness', 'deviceDescription', 'operation']);
const selectKnown = (shape: Record<string, unknown>, values: object | null) => Object.fromEntries(Object.keys(shape).map((key) => [key, (values as Record<string, string | number | null> | null)?.[key] ?? null]));
interface FormValues { device: Record<string, string | number | null>; kip?: Record<string, string | number | null>; zra?: Record<string, string | number | null> }
export default function DeviceCard({ projectId, deviceId, readonly, onClose, onCreated }: { projectId: number; deviceId: number | 'new'; readonly: boolean; onClose: () => void; onCreated: (id: number) => void }) {
  const { modal, message } = App.useApp();
  const client = useQueryClient(), location = useLocation();
  const [form] = Form.useForm();
  const isNew = deviceId === 'new';
  const [activeTab, setActiveTab] = useState('general');
  const [editing, setEditing] = useState(isNew);
  const [error, setError] = useState<string>();
  const dirty = useRef(false);
  const [hasChanges, setHasChanges] = useState(false);
  const version = useRef<string | null>(null);
  const query = useQuery({ queryKey: [...projectKey(projectId), 'device', deviceId], queryFn: ({ signal }) => workspaceApi.detail(projectId, deviceId as number, signal), enabled: !isNew });
  const detail = query.data;
  const category: DataCategory = (Form.useWatch(['device', 'dataCategory'], form) as DataCategory | undefined) ?? detail?.device.dataCategory ?? 'unknown';
  const setDirty = useCallback((value: boolean) => { dirty.current = value; setHasChanges(value); }, []);
  const resetForm = useCallback((current?: DeviceDetail) => {
    form.resetFields();
    form.setFieldsValue(current ? { device: selectKnown(deviceShape, current.device), kip: selectKnown(kipShape, current.kip), zra: selectKnown(zraShape, current.zra) } : { device: { dataCategory: 'kip' } });
    version.current = current?.device.updatedAt ?? null;
  }, [form]);
  useEffect(() => { if (!dirty.current) resetForm(detail); }, [detail, resetForm]);
  const changed = async () => { await client.invalidateQueries({ queryKey: projectKey(projectId) }); };
  const mutation = useMutation({ mutationFn: (input: CreateDeviceInput | UpdateDeviceInput) => isNew ? workspaceApi.create(projectId, input as CreateDeviceInput) : workspaceApi.update(projectId, deviceId, input as UpdateDeviceInput), onSuccess: async (result) => {
    setDirty(false); setEditing(false); setError(undefined);
    client.setQueryData([...projectKey(projectId), 'device', result.device.id], result);
    await changed();
    void message.success(isNew ? 'Устройство создано' : 'Изменения сохранены');
    if (isNew) onCreated(result.device.id);
  }, onError: (failure) => {
    const details = workspaceError(failure); setError(details.message);
    if (details.fieldErrors) form.setFields(Object.entries(details.fieldErrors).map(([name, errors]) => ({ name: name.split('.'), errors })));
  } });
  const blocker = useBlocker(({ currentLocation, nextLocation }) => (dirty.current || mutation.isPending) && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (blocker.state !== 'blocked' || mutation.isPending) return;
    const dialog = modal.confirm({ title: 'Есть несохранённые изменения', content: 'Продолжить переход и потерять изменения в карточке?', okText: 'Перейти без сохранения', cancelText: 'Остаться', onOk: () => { setDirty(false); blocker.proceed(); }, onCancel: () => blocker.reset() });
    return () => dialog.destroy();
  }, [blocker, modal, mutation.isPending, setDirty]);
  useEffect(() => { const guard = (event: BeforeUnloadEvent) => { if (dirty.current) { event.preventDefault(); event.returnValue = ''; } }; window.addEventListener('beforeunload', guard); return () => window.removeEventListener('beforeunload', guard); }, []);
  const submit = (values: FormValues, clearPreviousParameters = false) => {
    const body = { device: values.device, ...(category === 'kip' ? { kip: values.kip ?? {} } : category === 'zra' ? { zra: values.zra ?? {} } : {}), ...(!isNew ? { expectedUpdatedAt: version.current, clearPreviousParameters } : {}) };
    const validated = (isNew ? createDeviceSchema : updateDeviceSchema).safeParse(body);
    if (!validated.success) {
      form.setFields(validated.error.issues.map((issue) => ({ name: issue.path.map(String), errors: [issue.message] })));
      setError('Проверьте поля формы'); return;
    }
    if (!isNew && !clearPreviousParameters && detail?.device.dataCategory !== category && (detail?.kip || detail?.zra)) {
      modal.confirm({ title: 'Изменить категорию данных?', content: 'Параметры предыдущей категории будут очищены. Общие поля и назначения сигналов сохранятся.', okText: 'Изменить и сохранить', cancelText: 'Отмена', onOk: () => submit(values, true) }); return;
    }
    setError(undefined); mutation.mutate(validated.data);
  };
  const stageDocumentFields: StageDocumentFields = (values, updatedAt) => {
    if (!detail || detail.device.dataCategory !== 'kip' || readonly || editing || dirty.current ||
      mutation.isPending || detail.device.updatedAt !== updatedAt) {
      void query.refetch();
      return false;
    }
    resetForm(detail);
    for (const [field, value] of Object.entries(values)) form.setFieldValue(['kip', field], value);
    setEditing(true);
    setDirty(true);
    setActiveTab('parameters');
    return true;
  };
  const fields = (section: 'device' | 'kip' | 'zra', labels: Record<string, string>) => <div className="card-fields">{Object.entries(labels).map(([key, label]) => <Form.Item key={key} name={[section, key]} label={label} rules={section === 'device' && ['posDesignation', 'deviceType', 'dataCategory'].includes(key) ? [{ required: true, message: 'Обязательное поле' }] : undefined}>
    {key === 'parentDeviceReferenceId' ? <ParentDeviceSelect projectId={projectId} deviceId={deviceId} disabled={readonly || mutation.isPending} /> : key === 'dataCategory' ? <Select aria-label={label} options={[{ value: 'kip', label: 'КИП' }, { value: 'zra', label: 'ЗРА' }, { value: 'unknown', label: 'Не определена' }]} /> : numericFields.has(key) ? <InputNumber aria-label={label} min={key === 'parentDeviceReferenceId' ? 1 : 0} max={key === 'parentDeviceReferenceId' ? Number.MAX_SAFE_INTEGER : 1000000} precision={0} className="full-width" /> : multilineFields.has(key) ? <Input.TextArea aria-label={label} autoSize={{ minRows: 2, maxRows: 6 }} /> : <Input aria-label={label} allowClear maxLength={255} />}
  </Form.Item>)}</div>;
  const view = (labels: Record<string, string>, values?: object | null) => <dl className="detail-values">{Object.entries(labels).map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{key === 'parentDeviceReferenceId' ? <ParentDeviceLabel projectId={projectId} value={detail?.device.parentDeviceReferenceId} /> : key === 'dataCategory' ? ({ kip: 'КИП', zra: 'ЗРА', unknown: 'Не определена' }[category]) : String((values as Record<string, unknown> | null)?.[key] ?? '—')}</dd></div>)}</dl>;
  if (!isNew && query.isPending) return <Loading />;
  if (!isNew && query.isError) return <QueryError error={query.error} retry={query.refetch} />;
  return <section className="device-card" aria-label="Карточка устройства"><div className="card-header"><div><span className="eyebrow">{isNew ? 'Новое устройство' : 'Карточка устройства'}</span><Typography.Title level={4}>{detail?.device.posDesignation ?? 'Создание позиции'}</Typography.Title></div><Button type="text" icon={<CloseOutlined />} aria-label="Закрыть карточку" onClick={onClose} disabled={mutation.isPending} /></div>
    <div className="card-meta"><Tag>{({ kip: 'КИП', zra: 'ЗРА', unknown: 'Без категории' })[category]}</Tag>{hasChanges && <Tag color="gold">Не сохранено</Tag>}{!isNew && !editing && !readonly && <Button size="small" icon={<EditOutlined />} disabled={hasChanges} onClick={() => { resetForm(detail); setEditing(true); }}>Редактировать</Button>}</div>
    {!isNew && detail && <Link to={`/projects/${projectId}/wiring?wireTab=points&wireDeviceId=${detail.device.id}`}>Проводка устройства</Link>}
    {!isNew && detail && <Link className="device-remarks-link" to={`/projects/${projectId}/team?view=remarks&targetKind=device&targetId=${detail.device.id}`}>Замечания к устройству</Link>}
    {detail && (detail.kip && detail.device.dataCategory === 'kip' || detail.zra && detail.device.dataCategory === 'zra') &&
      <Link className="device-remarks-link" state={{ backSearch: location.search }} to={`/projects/${projectId}/engineering/${detail.device.dataCategory}/${detail.device.id}`}>Инженерные параметры</Link>}
    {!isNew && <TemplateBinding projectId={projectId} deviceId={deviceId as number} />}
    {error && <Alert type="error" showIcon message={error} />}
    <Form component={false} form={form} layout="vertical" disabled={readonly || mutation.isPending} onValuesChange={() => setDirty(true)} onFinish={submit} preserve>
      <ConfigProvider theme={{ components: { Tabs: { titleFontSize: 12, horizontalItemGutter: 6 } } }}><Tabs activeKey={activeTab} onChange={setActiveTab} onTabClick={setActiveTab} destroyInactiveTabPane={false} items={[{ key: 'general', label: 'Общее', forceRender: true, children: editing ? fields('device', deviceLabels) : view(deviceLabels, detail?.device) }, { key: 'parameters', label: <span aria-label={category === 'kip' ? 'Параметры КИП' : category === 'zra' ? 'Параметры ЗРА' : 'Параметры'} title={category === 'kip' ? 'Параметры КИП' : category === 'zra' ? 'Параметры ЗРА' : 'Параметры'}>{category === 'kip' ? 'КИП' : category === 'zra' ? 'ЗРА' : 'Параметры'}</span>, forceRender: true, children: category === 'unknown' ? <Typography.Text type="secondary">Для специальных параметров выберите категорию КИП или ЗРА.</Typography.Text> : editing ? fields(category, category === 'kip' ? kipLabels : zraLabels) : view(category === 'kip' ? kipLabels : zraLabels, category === 'kip' ? detail?.kip : detail?.zra) }, ...(!isNew ? [{ key: 'signals', label: `Сигналы · ${detail?.signals.length ?? 0}`, children: detail && (editing ? <Alert type="info" message="Сохраните или отмените изменения перед редактированием назначений." /> : <DeviceSignals projectId={projectId} detail={detail} readonly={readonly} changed={changed} onDirtyChange={setDirty} />) }, { key: 'documents', label: 'Документы', children: <DeviceDocuments projectId={projectId} deviceId={deviceId as number}
    readonly={readonly} isKip={detail?.device.dataCategory === 'kip'}
    onStage={readonly || editing || hasChanges ? undefined : stageDocumentFields} onDirtyChange={setDirty} /> }, { key: 'history', label: 'История', children: <DeviceHistory projectId={projectId} deviceId={deviceId as number} readonly={readonly} /> }] : [])]} /></ConfigProvider>
      {editing && <div className="card-actions"><Button type="primary" aria-label="Сохранить" icon={<SaveOutlined aria-hidden />} onClick={() => form.submit()} loading={mutation.isPending} disabled={readonly || (!isNew && !hasChanges)}>Сохранить</Button><Button disabled={mutation.isPending} onClick={() => { resetForm(detail); setDirty(false); setError(undefined); if (isNew) onClose(); else setEditing(false); }}>Отмена</Button></div>}
    </Form>
    {!isNew && !editing && !readonly && <div className="card-delete"><Popconfirm title="Удалить устройство?" description={`Параметры, назначения и связи с документами (${detail?.documentLinkCount ?? 0}) этой позиции будут удалены. Документы останутся в проекте.`} onConfirm={async () => { try { await workspaceApi.remove(projectId, deviceId, detail?.device.updatedAt ?? null); await changed(); onClose(); } catch (failure) { void message.error(workspaceError(failure).message); } }}><Button type="text" danger size="small">Удалить устройство</Button></Popconfirm></div>}
  </section>;
}
