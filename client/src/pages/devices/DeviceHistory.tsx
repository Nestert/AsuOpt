import { useState } from 'react';
import { Alert, App, Button, Collapse, Modal, Pagination, Space, Table, Typography } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../services/api';
import { projectKey, workspaceError } from '../../workspace/api';
import { Loading, QueryError } from '../../workspace/QueryState';
import { deviceLabels, kipLabels, zraLabels } from '../../../../server/src/contracts/devices';
import { auditActionLabels, type AuditInversePreview, type DeviceAuditEvent, type DeviceAuditPage } from '../../../../server/src/contracts/deviceAudit';

const format = (value: unknown) => value === null || value === undefined ? '—' : typeof value === 'object' ? JSON.stringify(value) : String(value);
const fieldLabel = (scope: string, field: string) => `${scope === 'device' ? '' : scope === 'kip' ? 'КИП · ' : 'ЗРА · '}${(scope === 'device' ? deviceLabels : scope === 'kip' ? kipLabels : zraLabels)[field as never] ?? field}`;
const changes = (event: DeviceAuditEvent) => {
  const rows: Array<{ key: string; field: string; before: unknown; after: unknown }> = [];
  for (const scope of ['device', 'kip', 'zra'] as const) for (const field of new Set([...Object.keys(event.before?.[scope] ?? {}), ...Object.keys(event.after?.[scope] ?? {})])) {
    const before = event.before?.[scope]?.[field], after = event.after?.[scope]?.[field];
    if (JSON.stringify(before??null) !== JSON.stringify(after??null)) rows.push({ key: `${scope}.${field}`, field: fieldLabel(scope, field), before, after });
  }
  for (const field of ['signals', 'overrides'] as const) if (JSON.stringify(event.before?.[field]??[]) !== JSON.stringify(event.after?.[field]??[])) rows.push({ key: field, field: field === 'signals' ? 'Назначения сигналов (ID, количество, источник)' : 'Исключённые сигналы (ID)', before: event.before?.[field], after: event.after?.[field] });
  if(JSON.stringify(event.before?.template??null)!==JSON.stringify(event.after?.template??null)){
    const template=(snapshot:DeviceAuditEvent['before'])=>snapshot?.template?snapshot.template.templateName+' · v'+snapshot.template.versionNumber:null;
    rows.push({key:'template',field:'Применённая версия шаблона',before:template(event.before),after:template(event.after)});
  }
  return rows;
};
export default function DeviceHistory({ projectId, deviceId, readonly }: { projectId: number; deviceId: number; readonly: boolean }) {
  const [page, setPage] = useState(1), [preview, setPreview] = useState<AuditInversePreview>(), [failure, setFailure] = useState<string>();
  const client = useQueryClient(), { message } = App.useApp(), base = `/v2/projects/${projectId}`;
  const history = useQuery({ queryKey: [...projectKey(projectId), 'history', deviceId, page], queryFn: async ({ signal }) => (await apiClient.get<DeviceAuditPage>(`${base}/devices/${deviceId}/history`, { params: { limit: 20, offset: (page - 1) * 20 }, signal })).data });
  const check = useMutation({ mutationFn: async (operationId: string) => (await apiClient.post<AuditInversePreview>(`${base}/operations/${operationId}/inverse/preview`, {})).data, onSuccess: data => { setPreview(data); setFailure(undefined); }, onError: error => { void message.error(workspaceError(error).message); } });
  const apply = useMutation({ mutationFn: async () => (await apiClient.post(`${base}/operations/${preview!.operationId}/inverse/apply`, { previewToken: preview!.previewToken })).data, onSuccess: async () => { setPreview(undefined); await client.invalidateQueries({ queryKey: projectKey(projectId) }); void message.success('Поля исходной операции восстановлены'); }, onError: error => setFailure(workspaceError(error).message) });
  const columns = [{ title: 'Поле', dataIndex: 'field', width: 160 }, { title: 'До', dataIndex: 'before', render: format, width: 200 }, { title: 'После', dataIndex: 'after', render: format, width: 200 }];
  if (history.isPending) return <Loading />;
  if (history.isError) return <QueryError error={history.error} retry={history.refetch} />;
  return <div className="device-history">
    <Typography.Paragraph type="secondary">История ведётся с включения журнала. Удаление устройства или файла не восстанавливает их автоматически.</Typography.Paragraph>
    {!history.data.total ? <Typography.Text type="secondary">Изменений в журнале пока нет</Typography.Text> : <><Collapse items={history.data.items.map(event => ({ key: event.id, label: <div><strong>{event.action.startsWith('inverse:') ? 'Обратное применение' : auditActionLabels[event.action] ?? event.action}</strong><div>{new Date(event.createdAt).toLocaleString('ru-RU')} · {event.actorId ? `Пользователь №${event.actorId}` : 'Система'} · {event.source}</div></div>, children: <><Typography.Paragraph type="secondary" copyable>{event.operationId}</Typography.Paragraph><Table rowKey="key" columns={columns} dataSource={changes(event)} scroll={{ x: 560 }} size="small" pagination={false} />{event.action === 'batch' && <Button className="spaced" disabled={readonly || check.isPending} loading={check.isPending && check.variables === event.operationId} onClick={() => check.mutate(event.operationId)}>Проверить обратное применение</Button>}</> }))} /><Pagination className="spaced" current={page} pageSize={20} total={history.data.total} showSizeChanger={false} onChange={setPage} /></>}
    <Modal open={!!preview} title="Обратное применение массовой операции" width={800} okText="Восстановить поля" cancelText="Отмена" maskClosable={false} closable={!apply.isPending} confirmLoading={apply.isPending} onCancel={() => { if (!apply.isPending) setPreview(undefined); }} onOk={() => apply.mutate()}>
      <Alert type="warning" showIcon message={`Будут восстановлены поля ${preview?.total ?? 0} устройств исходной операции`} description="Сервер повторно проверит текущие значения перед записью. При конфликте операция будет отменена целиком." />
      {failure && <Alert className="spaced" type="error" showIcon message={failure} />}
      <Space className="spaced full-width" direction="vertical">{preview?.items.map(item => <div key={item.deviceId}><Typography.Text strong>{item.designation}</Typography.Text><Table rowKey={row => `${row.scope}.${row.field}`} size="small" pagination={false} scroll={{ x: 560 }} dataSource={item.fields} columns={[{ title: 'Поле', render: (_, row) => fieldLabel(row.scope, row.field) }, { title: 'Сейчас', dataIndex: 'current', render: format }, { title: 'Восстановить', dataIndex: 'restore', render: format }]} /></div>)}</Space>
    </Modal>
  </div>;
}
