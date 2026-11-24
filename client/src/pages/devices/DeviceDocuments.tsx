import { useState } from 'react';
import { Alert, App, Button, ConfigProvider, Form, InputNumber, Modal, Popconfirm, Select, Space, Table, Typography } from 'antd';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../services/api';
import { projectKey, workspaceError, type Page } from '../../workspace/api';
import { Loading, QueryError } from '../../workspace/QueryState';
import { deviceDocumentSchema, documentRoleLabels, type DeviceDocumentInput, type DeviceDocumentLink } from '../../../../server/src/contracts/deviceDocuments';
import { documentsApi } from '../documents/api';
import PdfViewer, { type PdfViewerTarget } from '../documents/PdfViewer';
import { DocumentFieldAssistant, type StageDocumentFields } from './DocumentFieldAssistant';
import '../documents/documents.css';

export default function DeviceDocuments({ projectId, deviceId, readonly, isKip, onDirtyChange, onStage }: {
  projectId: number; deviceId: number; readonly: boolean; isKip: boolean;
  onDirtyChange: (dirty: boolean) => void; onStage?: StageDocumentFields;
}) {
  const [page, setPage] = useState(1), [adding, setAdding] = useState(false), [search, setSearch] = useState(''), [documentId, setDocumentId] = useState<number>(), [viewer, setViewer] = useState<PdfViewerTarget>(), [error, setError] = useState<string>();
  const [assistant, setAssistant] = useState<DeviceDocumentLink>();
  const [form] = Form.useForm<DeviceDocumentInput>(), client = useQueryClient(), { message } = App.useApp(), base = `/v2/projects/${projectId}/devices/${deviceId}/documents`;
  const linked = useQuery({ queryKey: [...projectKey(projectId), 'device-documents', deviceId, page], queryFn: async ({ signal }) => (await apiClient.get<Page<DeviceDocumentLink>>(base, { params: { limit: 20, offset: (page - 1) * 20 }, signal })).data });
  const options = useQuery({ queryKey: [...projectKey(projectId), 'link-document-picker', search], queryFn: ({ signal }) => documentsApi.list(projectId, { q: search, limit: 50, offset: 0 }, signal), enabled: adding });
  const versions = useInfiniteQuery({ queryKey: [...projectKey(projectId), 'link-document-versions', documentId], queryFn: ({ pageParam, signal }) => documentsApi.versions(projectId, documentId!, { q: '', limit: 50, offset: pageParam }, signal), initialPageParam: 0, getNextPageParam: result => result.offset + result.items.length < result.total ? result.offset + result.items.length : undefined, enabled: adding && !!documentId });
  const changed = async () => { await client.invalidateQueries({ queryKey: projectKey(projectId) }); };
  const add = useMutation({ mutationFn: async (input: DeviceDocumentInput) => (await apiClient.post(base, deviceDocumentSchema.parse(input))).data, onSuccess: async () => { setAdding(false); onDirtyChange(false); form.resetFields(); await changed(); }, onError: failure => setError(workspaceError(failure).message) });
  const remove = useMutation({ mutationFn: async (id: number) => apiClient.delete(`${base}/${id}`), onSuccess: changed, onError: failure => { void message.error(workspaceError(failure).message); } });
  const download = async (row: DeviceDocumentLink) => { try { if (!row.resolvedVersionId) return; const blob = await documentsApi.download(projectId, row.documentId, row.resolvedVersionId); const { saveDownload } = await import('../documents/api'); saveDownload(blob, row.filename!); } catch (failure) { void message.error(workspaceError(failure).message); } };
  return <div>
    <Typography.Paragraph type="secondary">Конкретная версия сохраняется в связи. Режим «Последняя версия» обновляет доступный файл при выпуске новой версии документа.</Typography.Paragraph>
    <Button disabled={readonly} onClick={() => { form.resetFields(); form.setFieldsValue({ role: 'passport', versionId: null, page: null }); setDocumentId(undefined); setError(undefined); setAdding(true); }}>Связать документ</Button>
    {linked.isError ? <QueryError error={linked.error} retry={linked.refetch} /> : linked.isPending ? <Loading /> : <Table<DeviceDocumentLink> className="spaced" rowKey="id" size="small" dataSource={linked.data.items} scroll={{ x: 650 }} pagination={{ current: page, pageSize: 20, total: linked.data.total, showSizeChanger: false, onChange: setPage }} columns={[
      { title: 'Документ', dataIndex: 'documentName', width: 180 }, { title: 'Роль', dataIndex: 'role', render: (role: DeviceDocumentInput['role']) => documentRoleLabels[role], width: 140 }, { title: 'Версия', width: 130, render: (_, row) => `${row.versionId === null ? 'Последняя · ' : ''}${row.resolvedVersionNumber ? `v${row.resolvedVersionNumber}` : 'Нет файла'}` },
      { title: 'Действия', width: 200, render: (_, row) => <Space wrap>
        {row.resolvedVersionId && row.filename?.toLowerCase().endsWith('.pdf') && <>
          <Button size="small" disabled={false} onClick={() => setViewer({ documentId: row.documentId, versionId: row.resolvedVersionId!, filename: row.filename!, page: row.page })}>Просмотр PDF</Button>
          {isKip && <Button size="small" disabled={false} onClick={() => setAssistant(row)}>Проверить поля</Button>}
        </>}
        <Button size="small" disabled={!row.resolvedVersionId} onClick={() => { void download(row); }}>Скачать</Button>
        <Popconfirm title="Удалить связь с документом?" description="Сам документ останется в проекте." onConfirm={() => remove.mutateAsync(row.id)}>
          <Button size="small" danger disabled={readonly || remove.isPending}>Удалить связь</Button>
        </Popconfirm>
      </Space> },
    ]} locale={{ emptyText: 'Документы этой позиции пока не связаны' }} />}
    <Modal open={adding} title="Документ устройства" okText="Сохранить связь" cancelText="Отмена" onOk={() => form.submit()} confirmLoading={add.isPending} onCancel={() => { if (!add.isPending) { setAdding(false); onDirtyChange(false); } }} maskClosable={false} closable={!add.isPending}>
      {error && <Alert type="error" message={error} />}
      <Form form={form} layout="vertical" disabled={add.isPending} onValuesChange={() => onDirtyChange(true)} onFinish={input => add.mutate(input)}>
        <Form.Item name="documentId" label="Документ проекта" rules={[{ required: true, message: 'Выберите документ' }]} extra="Поиск показывает первые 50 совпадений."><Select aria-label="Документ проекта" showSearch filterOption={false} onSearch={setSearch} options={options.data?.items.map(document => ({ value: document.id, label: document.name }))} loading={options.isFetching} onChange={id => { setDocumentId(id); form.setFieldValue('versionId', null); }} /></Form.Item>
        {options.isError && <QueryError error={options.error} retry={options.refetch} />}
        <Form.Item name="role" label="Роль документа"><Select aria-label="Роль документа" options={Object.entries(documentRoleLabels).map(([value, label]) => ({ value, label }))} /></Form.Item>
        <Form.Item name="versionId" label="Версия" normalize={value => value === 'latest' ? null : Number(value)} getValueProps={value => ({ value: value === null ? 'latest' : value === undefined ? undefined : String(value) })}><Select showSearch optionFilterProp="label" aria-label="Версия связи" disabled={!documentId || add.isPending} options={[{ value: 'latest', label: 'Последняя версия' }, ...(versions.data?.pages.flatMap(result => result.items).map(version => ({ value: String(version.id), label: `v${version.versionNumber} · ${version.filename}` })) ?? [])]}  /></Form.Item>
        {versions.isError && <QueryError error={versions.error} retry={versions.refetch} />}{versions.hasNextPage && <Button loading={versions.isFetchingNextPage} onClick={() => { void versions.fetchNextPage(); }}>Ещё версии</Button>}
        <Form.Item name="page" label="Страница PDF (необязательно)"><InputNumber aria-label="Страница PDF" min={1} max={1000000} precision={0} /></Form.Item>
      </Form>
    </Modal>
    {(assistant || viewer) && <ConfigProvider componentDisabled={false}>
      {assistant && <DocumentFieldAssistant link={assistant} onPage={setViewer} onStage={onStage}
        onClose={() => { setAssistant(undefined); void linked.refetch(); }} />}
      {viewer && <PdfViewer projectId={projectId} target={viewer} onClose={() => setViewer(undefined)} />}
    </ConfigProvider>}
  </div>;
}
