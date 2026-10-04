import { Alert, Button, Form, InputNumber, Modal, Radio, Space, Typography } from 'antd';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { controllerReserveSchema, type ControllerDto } from '../../../../server/src/contracts/ioPlacement';
import { projectKey } from '../../workspace/api';
import { ioPlacementApi as api } from './api';
import { schemaErrors, serverFormErrors } from './editorHelpers';
import type { IoGuard } from './useIoGuard';
export function ReserveEditor({ project, controller, guard, close }: { project: number; controller: ControllerDto; guard: IoGuard; close: () => void }) {
  const [base] = useState(controller);
  const [form] = Form.useForm(), [error, setError] = useState<string>(), client = useQueryClient(), mode = Form.useWatch('mode', form);
  const mutation = useMutation({ mutationFn: (body: Parameters<typeof api.reserve>[2]) => api.reserve(project, base.id, body),
    onSuccess: async () => { await client.invalidateQueries({ queryKey: projectKey(project) }); guard.complete(close); }, onError: value => { guard.end(); setError(serverFormErrors(form, value, { requiredReserve: 'counts' })); } });
  return <Modal open title={'Резерв · ' + controller.name} footer={null} onCancel={() => guard.leave(close)} maskClosable={false} className="io-editor"><Typography.Paragraph>Задайте требуемое число свободных каналов. Режимы универсального канала используют одну физическую ёмкость; итог показывает сводка.</Typography.Paragraph>
    {error && <Alert type="error" showIcon message={error} />}<Form form={form} layout="vertical" disabled={guard.busy} initialValues={{ mode: base.requiredReserve ? 'configured' : 'none', counts: base.requiredReserve ?? { AI: 0, AO: 0, DI: 0, DO: 0 } }} onValuesChange={() => guard.setDirty(true)} onFinish={values => {
      const body = controllerReserveSchema.safeParse({ expectedUpdatedAt: base.updatedAt, requiredReserve: values.mode === 'configured' ? values.counts : null });
      if (!body.success) { schemaErrors(form, body.error, { requiredReserve: 'counts' }); setError('Проверьте значения резерва'); return; } guard.begin(); mutation.mutate(body.data);
    }}><Form.Item name="mode" label="Настройка резерва"><Radio.Group options={[{ value: 'none', label: 'Не задан' }, { value: 'configured', label: 'Явные количества' }]} /></Form.Item>{mode === 'configured' && <div className="io-fields">{(['AI', 'AO', 'DI', 'DO'] as const).map(type => <Form.Item key={type} name={['counts', type]} label={'Резерв ' + type} rules={[{ required: true, message: 'Задайте количество' }]}><InputNumber min={0} max={1000000} precision={0} style={{ width: '100%' }} /></Form.Item>)}</div>}<Space><Button aria-label="Сохранить резерв" type="primary" htmlType="submit" loading={mutation.isPending} disabled={guard.busy || !guard.dirty}>Сохранить резерв</Button><Button disabled={guard.busy} onClick={() => guard.leave(close)}>Отмена</Button></Space></Form></Modal>;
}
