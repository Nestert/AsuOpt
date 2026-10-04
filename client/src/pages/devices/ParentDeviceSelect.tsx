import { useEffect, useState } from 'react';
import { Button, Select, Space, Typography } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { projectKey, workspaceApi } from '../../workspace/api';

export function ParentDeviceLabel({ projectId, value }: { projectId: number; value?: number | null }) {
  const query = useQuery({ queryKey: [...projectKey(projectId), 'device', value], queryFn: ({ signal }) => workspaceApi.detail(projectId, value!, signal), enabled: !!value });
  if (!value) return <>—</>;
  if (query.isError) return <Typography.Text type="danger">Родитель недоступен <Button type="link" size="small" onClick={() => { void query.refetch(); }}>Повторить</Button></Typography.Text>;
  return <>{query.data ? `${query.data.device.posDesignation} · ${query.data.device.deviceType}` : 'Загрузка родителя…'}</>;
}

export default function ParentDeviceSelect({ projectId, deviceId, value, onChange, disabled }: { projectId: number; deviceId: number | 'new'; value?: number | null; onChange?: (value: number | null) => void; disabled?: boolean }) {
  const [search, setSearch] = useState(''), [query, setQuery] = useState('');
  useEffect(() => { const timer = setTimeout(() => setQuery(search.trim()), 250); return () => clearTimeout(timer); }, [search]);
  const list = useQuery({ queryKey: [...projectKey(projectId), 'parent-options', query], queryFn: ({ signal }) => workspaceApi.list(projectId, { q: query, limit: 50, offset: 0, sort: 'posDesignation', order: 'ASC' }, signal) });
  const current = useQuery({ queryKey: [...projectKey(projectId), 'device', value], queryFn: ({ signal }) => workspaceApi.detail(projectId, value!, signal), enabled: !!value });
  const searching = query !== search.trim() || list.isFetching;
  const items = searching ? [] : list.data?.items.filter(item => item.id !== deviceId) ?? [];
  if (current.data && !items.some(item => item.id === value)) items.unshift(current.data.device);
  return <Select aria-label="Родительское устройство" value={value ?? undefined} onChange={next => onChange?.(next ?? null)} disabled={disabled} allowClear showSearch filterOption={false} onSearch={setSearch} loading={searching || current.isFetching} options={items.map(item => ({ value: item.id, label: `${item.posDesignation} · ${item.deviceType}` }))} placeholder="Найти по обозначению или описанию"
    notFoundContent={list.isError ? <Space direction="vertical"><Typography.Text type="danger">Не удалось загрузить устройства</Typography.Text><Button size="small" onClick={() => { void list.refetch(); }}>Повторить</Button></Space> : searching ? 'Загрузка…' : 'Устройства не найдены'}
    dropdownRender={menu => <>{menu}{list.data && list.data.total > 50 && <Typography.Paragraph type="secondary" style={{ margin: 8 }}>Показаны первые 50. Уточните поиск.</Typography.Paragraph>}{current.isError && <Typography.Paragraph type="danger" style={{ margin: 8 }}>Выбранный родитель недоступен. Обновите карточку.</Typography.Paragraph>}</>} />;
}
