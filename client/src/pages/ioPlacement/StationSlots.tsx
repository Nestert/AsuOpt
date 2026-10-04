import { useRef, useState } from 'react';
import { Alert, Button, Form, Input, InputNumber, Modal, Space, Table, Typography } from 'antd';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { slotCreateSchema, slotPatchSchema, type SlotDto } from '../../../../server/src/contracts/ioPlacement';
import { projectKey, workspaceError } from '../../workspace/api';
import { QueryError } from '../../workspace/QueryState';
import { ioPlacementApi as api } from './api';
import { FamiliesField } from './FamiliesField';
import { schemaErrors, serverFormErrors } from './editorHelpers';
import type { IoGuard } from './useIoGuard';
export function StationSlots({ project, stationId, readonly, guard }: { project: number; stationId: string; readonly: boolean; guard: IoGuard }) {
  const query = useQuery({ queryKey: [...projectKey(project), 'io', 'slots', stationId], queryFn: ({ signal }) => api.slots(project, stationId, signal) });
  const [editor, setEditor] = useState<{ row?: SlotDto }>(), [deleting, setDeleting] = useState<SlotDto>(), [error, setError] = useState<string>();
  const [form] = Form.useForm(), client = useQueryClient(), key = useRef<string | undefined>(undefined);
  const done = async () => { await client.invalidateQueries({ queryKey: projectKey(project) }); guard.complete(() => { setEditor(undefined); setDeleting(undefined); setError(undefined); }); };
  const save = useMutation({ mutationFn: (values: { label: string; ordinal: number; acceptedFamilies: string[] | null }) => editor?.row ? api.updateSlot(project, editor.row.id, { expectedUpdatedAt: editor.row.updatedAt, changes: { label: values.label, acceptedFamilies: values.acceptedFamilies } }) : api.createSlot(project, stationId, values), onSuccess: done, onError: value => { guard.end(); setError(serverFormErrors(form, value)); } });
  const remove = useMutation({ mutationFn: () => api.removeSlot(project, deleting!.id, { expectedUpdatedAt: deleting!.updatedAt, confirmation: 'УДАЛИТЬ', requestKey: key.current! }), onSuccess: done, onError: value => { guard.end(); setError(workspaceError(value).message); } });
  const open = (row?: SlotDto) => { form.resetFields(); form.setFieldsValue(row ?? { label: '', acceptedFamilies: null }); setError(undefined); setEditor({ row }); };
  return <div className="io-stack"><Typography.Title level={5}>Позиции станции</Typography.Title><Typography.Text type="secondary">Метки вводятся явно. Порядок определяет последовательность; неизвестные семейства не разрешают установку.</Typography.Text>
    {!readonly && <Button disabled={guard.busy || guard.dirty} onClick={() => open()}>Добавить слот</Button>}{query.isError ? <QueryError error={query.error} retry={query.refetch} /> : <Table<SlotDto> size="small" rowKey="id" loading={query.isPending || query.isFetching} dataSource={query.data?.items ?? []} pagination={{ pageSize: 25, showSizeChanger: false }} scroll={{ x: 640 }} columns={[
      { title: 'Метка', dataIndex: 'label' }, { title: 'Порядок', dataIndex: 'ordinal' }, { title: 'Семейства', render: (_, row) => row.acceptedFamilies === null ? 'Неизвестны' : row.acceptedFamilies.length ? row.acceptedFamilies.join(', ') : 'Ни одно семейство' },
      { title: 'Установка', render: (_, row) => row.moduleId ? <Link to={'/projects/' + project + '/io?tab=structure&kind=module&entityId=' + row.moduleId}>Открыть модуль</Link> : 'Свободен' },
      { title: 'Действия', render: (_, row) => !readonly && <Space><Button size="small" disabled={guard.busy || guard.dirty} onClick={() => open(row)}>Изменить слот {row.label}</Button><Button size="small" danger disabled={!!row.moduleId || guard.busy || guard.dirty} onClick={() => { setDeleting(row); key.current = crypto.randomUUID(); setError(undefined); }}>Удалить слот {row.label}</Button></Space> },
    ]} />}
    <Modal open={!!editor} title={editor?.row ? 'Изменить слот' : 'Добавить слот'} footer={null} maskClosable={false} onCancel={() => guard.leave(() => setEditor(undefined))}>{error && <Alert type="error" message={error} />}<Form form={form} layout="vertical" disabled={guard.busy} onValuesChange={() => guard.setDirty(true)} onFinish={values => {
      const result = editor?.row ? slotPatchSchema.shape.changes.safeParse({ label: values.label, acceptedFamilies: values.acceptedFamilies }) : slotCreateSchema.safeParse(values);
      if (!result.success) { schemaErrors(form, result.error); return; } guard.begin(); save.mutate({ ...values, ...result.data });
    }}><Form.Item name="label" label="Метка слота" rules={[{ required: true }]}><Input maxLength={64} /></Form.Item><Form.Item name="ordinal" label="Порядок слота (0 и более)" rules={editor?.row ? [] : [{ required: true }]}><InputNumber min={0} max={1000000} precision={0} disabled={!!editor?.row || guard.busy} /></Form.Item><Form.Item name="acceptedFamilies" label="Допустимые семейства"><FamiliesField disabled={guard.busy} /></Form.Item><Space><Button aria-label="Сохранить слот" type="primary" htmlType="submit" loading={save.isPending} disabled={guard.busy || !guard.dirty}>Сохранить слот</Button><Button disabled={guard.busy} onClick={() => guard.leave(() => setEditor(undefined))}>Отмена</Button></Space></Form></Modal>
    <Modal open={!!deleting} title="Удалить слот?" maskClosable={false} okText="Удалить слот" cancelText="Отмена" okButtonProps={{ danger: true, 'aria-label': 'Подтвердить удаление слота' }} confirmLoading={remove.isPending} cancelButtonProps={{ disabled:guard.busy }} onCancel={() => { if (!guard.busy) setDeleting(undefined); }} onOk={() => { guard.begin(); remove.mutate(); }}><Typography.Paragraph>Будет удалена свободная позиция {deleting?.label}. Занятый слот сервер не удаляет.</Typography.Paragraph>{error && <Alert type="error" message={error} />}</Modal>
  </div>;
}
