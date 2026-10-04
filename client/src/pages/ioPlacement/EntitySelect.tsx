import { useState } from 'react';
import { Button, Select } from 'antd';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { projectKey } from '../../workspace/api';
import { QueryError } from '../../workspace/QueryState';
import { ioPlacementApi as api } from './api';
import type { IoEntityKind } from '../../../../server/src/contracts/ioPlacement';
export function EntitySelect({ project, kind, value, onChange, disabled, label, id }: { project: number; kind: IoEntityKind | 'definition'; value?: string; onChange?: (id?: string) => void; disabled?: boolean; label?: string; id?: string }) {
  const [q, setQ] = useState('');
  const list = useInfiniteQuery({ queryKey: [...projectKey(project), 'io', 'entity-options', kind, q], initialPageParam: 0,
    queryFn: ({ signal, pageParam }) => api.list(project, kind, { q, limit: 25, offset: pageParam }, signal),
    getNextPageParam: page => page.offset + page.items.length < page.total ? page.offset + page.items.length : undefined });
  const detail = useQuery({ queryKey: [...projectKey(project), 'io', kind, value], queryFn: ({ signal }) => api.get(project, kind, value!, signal), enabled: !!value });
  const options = list.data?.pages.flatMap(page => page.items) ?? [];
  if (detail.data && !options.some(row => row.id === detail.data.id)) options.push(detail.data);
  return <><Select id={id} aria-label={label} style={{ width: '100%' }} value={value} onChange={onChange} disabled={disabled} allowClear showSearch filterOption={false} onSearch={setQ} loading={list.isFetching || detail.isFetching}
    options={options.map(row => ({ value: row.id, label: row.name + ('archived' in row && row.archived ? ' · Архив' : '') }))}
    dropdownRender={menu => <>{menu}{list.hasNextPage && <Button type="link" loading={list.isFetchingNextPage} onMouseDown={event => event.preventDefault()} onClick={() => { void list.fetchNextPage(); }}>Ещё варианты</Button>}</>} />
    {list.isError && <QueryError error={list.error} retry={list.refetch} />}{detail.isError && <QueryError error={detail.error} retry={detail.refetch} />}</>;
}
