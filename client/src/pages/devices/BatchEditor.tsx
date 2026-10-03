import { useMemo, useState } from 'react';
import { Alert, App, Button, Input, InputNumber, Modal, Select, Space, Table, Tag, Typography } from 'antd';
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { batchPreviewSchema, deviceLabels, kipLabels, zraLabels } from '../../../../server/src/contracts/devices';
import { projectKey, workspaceApi, workspaceError, type BatchInput, type BatchPreview } from '../../workspace/api';
interface Change { key: number; field: string; operation: 'keep' | 'set' | 'clear'; value: string | number | null }
export default function BatchEditor({ projectId, ids, onClose }: { projectId: number; ids: number[]; onClose: () => void }) {
  const { message } = App.useApp();
  const client = useQueryClient();
  const [rows, setRows] = useState<Change[]>([{ key: 1, field: 'device.description', operation: 'keep', value: '' }]);
  const [error, setError] = useState<string>();
  const [preview, setPreview] = useState<{ result: BatchPreview; input: BatchInput }>();
  const options = useMemo(() => [{ label: 'Общие поля', options: Object.entries(deviceLabels).filter(([key]) => !['posDesignation', 'dataCategory', 'parentDeviceReferenceId'].includes(key)).map(([value, label]) => ({ value: `device.${value}`, label })) }, { label: 'КИП · только для КИП', options: Object.entries(kipLabels).map(([value, label]) => ({ value: `kip.${value}`, label })) }, { label: 'ЗРА · только для ЗРА', options: Object.entries(zraLabels).map(([value, label]) => ({ value: `zra.${value}`, label })) }], []);
  const update = (key: number, value: Partial<Change>) => { setRows((current) => current.map((row) => row.key === key ? { ...row, ...value } : row)); setPreview(undefined); setError(undefined); };
  const check = useMutation({ mutationFn: async () => {
    const changes: Record<string, Record<string, unknown>> = { device: {}, kip: {}, zra: {} };
    const seen = new Set<string>();
    for (const row of rows) {
      if (seen.has(row.field)) throw new Error('Одно поле можно выбрать только один раз');
      seen.add(row.field); const [section, field] = row.field.split('.');
      changes[section][field] = row.operation === 'set' ? { operation: 'set', value: row.value } : { operation: row.operation };
    }
    const validated = batchPreviewSchema.safeParse({ deviceIds: ids, changes });
    if (!validated.success) throw new Error(validated.error.issues.map((item) => `${item.path.join('.')}: ${item.message}`).join('; '));
    const result = await workspaceApi.preview(projectId, validated.data);
    return { input: validated.data, result };
  }, onSuccess: setPreview, onError: (failure) => { setError(workspaceError(failure).message); } });
  const apply = useMutation({ mutationFn: () => workspaceApi.apply(projectId, { ...preview!.input, previewToken: preview!.result.previewToken }), onSuccess: async ({ updated }) => { await client.invalidateQueries({ queryKey: projectKey(projectId) }); void message.success(`Обновлено устройств: ${updated}`); onClose(); }, onError: (failure) => { setError(workspaceError(failure).message); setPreview(undefined); } });
  const busy = check.isPending || apply.isPending;
  const changesText = (item: BatchPreview['items'][number]) => rows.filter((row) => row.operation !== 'keep').map((row) => {
    const [section, field] = row.field.split('.') as ['device' | 'kip' | 'zra', string];
    const before = (item.before[section] as Record<string, unknown> | null)?.[field];
    const after = (item.after[section] as Record<string, unknown> | null)?.[field];
    const label = ({ device: deviceLabels, kip: kipLabels, zra: zraLabels }[section] as Record<string, string>)[field];
    return <div key={row.key}>{label}: <span className="old-value">{String(before ?? '∅')}</span> → {String(after ?? '∅')}</div>;
  });
  return <Modal open title={`Массовое редактирование · ${ids.length} позиций`} width={820} onCancel={() => { if (!busy) onClose(); }} maskClosable={!busy} closable={!busy} footer={<Space><Button onClick={onClose} disabled={busy}>Отмена</Button><Button onClick={() => check.mutate()} loading={check.isPending} disabled={apply.isPending}>Проверить изменения</Button><Button type="primary" disabled={!preview || preview.result.affected === 0 || busy} loading={apply.isPending} onClick={() => apply.mutate()}>Применить · {preview?.result.affected ?? 0}</Button></Space>}>
    <Alert type="info" showIcon message="Изменения применяются ко всему выбранному набору одной операцией." description="«Не менять» сохраняет текущее значение; «Задать» записывает новое; «Очистить» удаляет значение. Специальные поля требуют одинаковой категории выбранных устройств." />
    <div className="batch-fields">{rows.map((row) => <div key={row.key} className="batch-row"><Select aria-label="Поле изменения" value={row.field} options={options} showSearch optionFilterProp="label" disabled={busy} onChange={(field) => update(row.key, { field, value: field.endsWith('controlPoints') || field.endsWith('fittingsCount') ? 0 : '' })} /><Select aria-label="Действие" value={row.operation} disabled={busy} options={[{ value: 'keep', label: 'Не менять' }, { value: 'set', label: 'Задать' }, { value: 'clear', label: 'Очистить' }]} onChange={(operation) => update(row.key, { operation })} />{row.field.endsWith('controlPoints') || row.field.endsWith('fittingsCount') ? <InputNumber aria-label="Новое значение" min={0} max={1000000} precision={0} value={typeof row.value === 'number' ? row.value : null} disabled={busy || row.operation !== 'set'} onChange={(value) => update(row.key, { value })} /> : <Input aria-label="Новое значение" value={String(row.value ?? '')} disabled={busy || row.operation !== 'set'} onChange={(event) => update(row.key, { value: event.target.value })} />}<Button aria-label="Удалить поле" icon={<DeleteOutlined />} disabled={busy || rows.length === 1} onClick={() => { setRows((current) => current.filter((item) => item.key !== row.key)); setPreview(undefined); }} /></div>)}</div>
    <Button icon={<PlusOutlined />} disabled={busy} onClick={() => { setRows((current) => [...current, { key: Math.max(...current.map((row) => row.key)) + 1, field: 'device.deviceType', operation: 'keep', value: '' }]); setPreview(undefined); }}>Добавить поле</Button>
    {error && <Alert type="error" message={error} className="spaced" />}
    {preview && <div className="spaced"><Typography.Text strong>Будут изменены: {preview.result.affected} из {preview.result.total}</Typography.Text><Table rowKey={(item) => item.before.device.id} size="small" dataSource={preview.result.items} pagination={{ pageSize: 10 }} columns={[{ title: 'Обозначение', render: (_, item) => item.before.device.posDesignation }, { title: 'Изменения', render: (_, item) => changesText(item) }, { title: '', width: 100, render: (_, item) => <Tag color={item.changed ? 'blue' : undefined}>{item.changed ? 'Изменится' : 'Без изменений'}</Tag> }]} /></div>}
  </Modal>;
}
