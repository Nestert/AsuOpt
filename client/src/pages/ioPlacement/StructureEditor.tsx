import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Descriptions, Form, Input, Modal, Space, Typography } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { cabinetCreateSchema, controllerCreateSchema, stationCreateSchema, stationPatchSchema, modulePatchSchema, type CabinetDto, type ControllerDto, type StationDto, type ModuleDto, type IoEntityKind } from '../../../../server/src/contracts/ioPlacement';
import { projectKey, workspaceError } from '../../workspace/api';
import { Loading, QueryError } from '../../workspace/QueryState';
import { ioPlacementApi as api } from './api';
import { EntitySelect } from './EntitySelect';
import { FamiliesField } from './FamiliesField';
import { StationSlots } from './StationSlots';
import { DefinitionContent } from './DefinitionContent';
import { nullableNote, nullableText, schemaErrors, serverFormErrors } from './editorHelpers';
import type { IoGuard } from './useIoGuard';
export const structureLabels: Record<IoEntityKind, string> = { cabinet: 'Шкаф', controller: 'ПЛК', station: 'Станция', module: 'Модуль' };
type Snapshot = { kind: 'cabinet'; row: CabinetDto } | { kind: 'controller'; row: ControllerDto } | { kind: 'station'; row: StationDto } | { kind: 'module'; row: ModuleDto };
export async function structureSnapshot(project: number, kind: IoEntityKind, id: string, signal?: AbortSignal): Promise<Snapshot> {
  switch (kind) {
    case 'cabinet': return { kind, row: await api.get(project, kind, id, signal) };
    case 'controller': return { kind, row: await api.get(project, kind, id, signal) };
    case 'station': return { kind, row: await api.get(project, kind, id, signal) };
    case 'module': return { kind, row: await api.get(project, kind, id, signal) };
  }
}
type Write = { kind: 'cabinet'; values: Parameters<typeof api.createCabinet>[1] } | { kind: 'controller'; values: Parameters<typeof api.createController>[1] } | { kind: 'station'; values: Parameters<typeof api.createStation>[1] | Parameters<typeof api.updateStation>[2]['changes'] } | { kind: 'module'; values: { name: string } };
export function StructureEditor({ project, kind, id, parentId, readonly, guard, close, reserve }: { project: number; kind: IoEntityKind; id?: string; parentId?: string; readonly: boolean; guard: IoGuard; close: () => void; reserve: (id: string) => void }) {
  const [form] = Form.useForm(), [snapshot, setSnapshot] = useState<Snapshot>(), [error, setError] = useState<string>(), [deleting, setDeleting] = useState(false);
  const receipt = useRef<{ stamp: string; key: string } | undefined>(undefined), client = useQueryClient();
  const detail = useQuery({ queryKey: [...projectKey(project), 'io', 'structure', kind, id], queryFn: ({ signal }) => structureSnapshot(project, kind, id!, signal), enabled: !!id });
  useEffect(() => {
    if (detail.data && !guard.dirty && !guard.busy) { setSnapshot(detail.data); form.setFieldsValue(detail.data.row); }
  }, [detail.data, guard.dirty, guard.busy, form]);
  const done = async () => { await client.invalidateQueries({ queryKey: projectKey(project) }); guard.complete(close); };
  const save = useMutation({ mutationFn: async (input: Write) => {
    const stamp = snapshot?.row.updatedAt;
    switch (input.kind) {
      case 'cabinet': return id ? api.updateCabinet(project, id, { expectedUpdatedAt: stamp!, changes: input.values }) : api.createCabinet(project, input.values);
      case 'controller': return id ? api.updateController(project, id, { expectedUpdatedAt: stamp!, changes: input.values }) : api.createController(project, input.values);
      case 'station': return id ? api.updateStation(project, id, { expectedUpdatedAt: stamp!, changes: input.values }) : api.createStation(project, input.values as Parameters<typeof api.createStation>[1]);
      case 'module': return api.updateModule(project, id!, { expectedUpdatedAt: stamp!, changes: input.values });
    }
  }, onSuccess: done, onError: value => { guard.end(); setError(serverFormErrors(form, value)); } });
  const remove = useMutation({ mutationFn: () => api.remove(project, kind, id!, { expectedUpdatedAt: receipt.current!.stamp, requestKey: receipt.current!.key, confirmation: 'УДАЛИТЬ' }), onSuccess: done, onError: value => { guard.end(); setError(workspaceError(value).message); } });
  const submit = (values: Record<string, unknown>) => {
    const common = { name: values.name, model: nullableText(values.model) };
    if (kind === 'cabinet') { const result = cabinetCreateSchema.safeParse({ name: values.name, location: nullableText(values.location), description: nullableNote(values.description) }); if (!result.success) { schemaErrors(form, result.error); return; } guard.begin(); save.mutate({ kind, values: result.data }); }
    else if (kind === 'controller') { const result = controllerCreateSchema.safeParse({ ...common, cabinetId: values.cabinetId, description: nullableNote(values.description) }); if (!result.success) { schemaErrors(form, result.error); return; } guard.begin(); save.mutate({ kind, values: result.data }); }
    else if (kind === 'station') { const input = { ...common, cabinetId: values.cabinetId, ...(!id ? { controllerId: values.controllerId, slots: values.slots ?? [] } : {}) }, result = id ? stationPatchSchema.shape.changes.safeParse(input) : stationCreateSchema.safeParse(input); if (!result.success) { schemaErrors(form, result.error); setError('Проверьте станцию и явные позиции слотов'); return; } guard.begin(); save.mutate({ kind, values: result.data }); }
    else { const result = modulePatchSchema.shape.changes.safeParse({ name: values.name }); if (!result.success) { schemaErrors(form, result.error); return; } guard.begin(); save.mutate({ kind, values: result.data }); }
  };
  const row = snapshot?.row, hasChildren = snapshot?.kind === 'cabinet' ? !!(snapshot.row.controllers || snapshot.row.stations) : snapshot?.kind === 'controller' ? !!snapshot.row.stations : snapshot?.kind === 'station' ? !!snapshot.row.modules : snapshot?.kind === 'module' ? !!snapshot.row.occupiedChannels : false;
  return <Modal open title={(id ? 'Карточка · ' : 'Создать · ') + structureLabels[kind]} width={820} className="io-editor" footer={null} maskClosable={false} onCancel={() => guard.leave(close)}>
    {id && detail.isError ? <QueryError error={detail.error} retry={detail.refetch} /> : id && !snapshot ? <Loading /> : <>
      {error && <Alert type="error" showIcon message={error} />}{id && <Descriptions size="small" column={2} items={[{ key: 'name', label: 'Объект', children: row?.name }, { key: 'date', label: 'Изменено', children: row ? new Date(row.updatedAt).toLocaleString('ru-RU') : '—' }]} />}
      <Form form={form} layout="vertical" disabled={readonly || guard.busy} initialValues={!id ? { name: '', location: null, description: null, model: null, ...(kind === 'controller' ? { cabinetId: parentId } : {}), ...(kind === 'station' ? { controllerId: parentId, slots: [] } : {}) } : undefined} onValuesChange={() => { guard.setDirty(true); setError(undefined); }} onFinish={submit}>
        <Form.Item name="name" label="Имя объекта" rules={[{ required: true, message: 'Введите имя' }]}><Input maxLength={255} /></Form.Item>
        {kind === 'cabinet' ? <><Form.Item name="location" label="Расположение шкафа"><Input maxLength={255} /></Form.Item><Form.Item name="description" label="Описание"><Input.TextArea maxLength={10000} autoSize={{ minRows: 2, maxRows: 5 }} /></Form.Item></> : kind !== 'module' && <>
          {kind === 'station' && <Form.Item name="controllerId" label="Контроллер станции" rules={[{ required: true }]}><EntitySelect project={project} kind="controller" label="Контроллер станции" disabled={!!id || readonly || guard.busy} /></Form.Item>}
          <Form.Item name="cabinetId" label={kind === 'station' ? 'Шкаф размещения станции' : 'Шкаф контроллера'} rules={[{ required: true }]}><EntitySelect project={project} kind="cabinet" label={kind === 'station' ? 'Шкаф размещения станции' : 'Шкаф контроллера'} disabled={readonly || guard.busy} /></Form.Item>
          <Form.Item name="model" label="Модель"><Input maxLength={255} /></Form.Item>{kind === 'controller' && <Form.Item name="description" label="Описание"><Input.TextArea maxLength={10000} autoSize={{ minRows: 2, maxRows: 5 }} /></Form.Item>}
        </>}
        {kind === 'station' && !id && <Form.List name="slots">{(fields, { add, remove }) => <><Typography.Title level={5}>Явные слоты станции</Typography.Title><Typography.Paragraph type="secondary">Порядок сверху вниз определяет последовательность (0, 1, …). Метки и семейства вводятся инженером.</Typography.Paragraph>{fields.map((field, index) => <div className="io-slot-row" key={field.key}><Typography.Text>Позиция {index}</Typography.Text><Form.Item name={[field.name, 'label']} label={'Метка позиции ' + index} rules={[{ required: true }]}><Input maxLength={64} /></Form.Item><Form.Item name={[field.name, 'acceptedFamilies']} label={'Семейства позиции ' + index}><FamiliesField disabled={readonly || guard.busy} /></Form.Item><Button danger disabled={readonly || guard.busy} onClick={() => remove(field.name)}>Убрать позицию {index}</Button></div>)}<Button disabled={readonly || guard.busy || fields.length >= 500} onClick={() => add({ label: '', acceptedFamilies: null })}>Добавить позицию станции</Button></>}</Form.List>}
        <Space wrap className="spaced"><Button aria-label="Сохранить объект" type="primary" htmlType="submit" loading={save.isPending} disabled={readonly || guard.busy || !guard.dirty}>Сохранить</Button><Button disabled={guard.busy} onClick={() => guard.leave(close)}>{readonly ? 'Закрыть' : 'Отмена'}</Button>
          {snapshot?.kind === 'controller' && <Button disabled={readonly || guard.busy || guard.dirty} onClick={() => reserve(snapshot.row.id)}>Настроить резерв</Button>}
          {id && <Button danger disabled={readonly || guard.busy || guard.dirty || hasChildren} onClick={() => { if (!row) return; if (receipt.current?.stamp !== row.updatedAt) receipt.current = { stamp: row.updatedAt, key: crypto.randomUUID() }; setError(undefined); setDeleting(true); }}>Удалить объект</Button>}
        </Space>
      </Form>
      {hasChildren && <Typography.Paragraph type="secondary">Перед удалением освободите подключения или удалите зависимое оборудование. Занятые связи сервер защищает отдельно.</Typography.Paragraph>}
      {snapshot?.kind === 'station' && <StationSlots project={project} stationId={snapshot.row.id} readonly={readonly} guard={guard} />}
      {snapshot?.kind === 'module' && <div className="spaced"><Typography.Title level={5}>Неизменяемая конфигурация установки</Typography.Title><Typography.Paragraph>Слоты: {snapshot.row.slotLabels.join(', ')}. Изменение каталога не изменяет эту установку.</Typography.Paragraph><DefinitionContent content={snapshot.row.configuration} /></div>}
      <Modal open={deleting} title="Удалить объект I/O?" maskClosable={false} okText="Удалить объект" cancelText="Отмена" okButtonProps={{ danger: true, 'aria-label': 'Подтвердить удаление объекта', disabled: guard.busy }} cancelButtonProps={{ disabled: guard.busy }} confirmLoading={remove.isPending} onCancel={() => { if (!guard.busy) setDeleting(false); }} onOk={() => { guard.begin(); remove.mutate(); }}><Typography.Paragraph>Будет удалён объект «{row?.name}». Удаление структуры не меняет количества сигналов устройства. Операция не имеет автоматического восстановления.</Typography.Paragraph>{error && <Alert type="error" message={error} />}</Modal>
    </>}
  </Modal>;
}
