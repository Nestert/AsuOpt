import { useState } from 'react';
import { Button, Table } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { apiClient } from '../../services/api';
import { projectKey, type Page } from '../../workspace/api';
import { QueryError } from '../../workspace/QueryState';
import { documentRoleLabels, type DocumentDeviceLink } from '../../../../server/src/contracts/deviceDocuments';
export default function DocumentDevices({ projectId, documentId }: { projectId: number; documentId: number }) {
  const [page, setPage] = useState(1), navigate = useNavigate();
  const links = useQuery({ queryKey: [...projectKey(projectId), 'document-devices', documentId, page], queryFn: async ({ signal }) => (await apiClient.get<Page<DocumentDeviceLink>>(`/v2/projects/${projectId}/documents/${documentId}/devices`, { params: { limit: 20, offset: (page - 1) * 20 }, signal })).data });
  return links.isError ? <QueryError error={links.error} retry={links.refetch} /> : <Table<DocumentDeviceLink> className="spaced" rowKey="id" loading={links.isPending} dataSource={links.data?.items ?? []} pagination={{ current: page, pageSize: 20, total: links.data?.total ?? 0, showSizeChanger: false, onChange: setPage }} columns={[{ title: 'Устройство', render: (_, row) => <Button type="link" onClick={() => { void navigate(`/projects/${projectId}/devices/${row.deviceId}`); }}>{row.designation}</Button> }, { title: 'Роль', dataIndex: 'role', render: (role: DocumentDeviceLink['role']) => documentRoleLabels[role] }, { title: 'Версия', dataIndex: 'versionId', render: value => value === null ? 'Последняя' : `ID ${value}` }, { title: 'Страница', dataIndex: 'page' }]} locale={{ emptyText: 'Связанных устройств нет' }} />;
}
