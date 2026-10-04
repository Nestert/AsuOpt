import { useState } from 'react';
import { Button, Tree, Typography } from 'antd';
import type { DataNode } from 'antd/es/tree';
import { useInfiniteQuery, useQueries, useQueryClient } from '@tanstack/react-query';
import { projectKey } from '../../workspace/api';
import { Loading, QueryError } from '../../workspace/QueryState';
import { ioPlacementApi as api } from './api';
import type { IoEntityKind } from '../../../../server/src/contracts/ioPlacement';

export interface TreeSelection { kind: IoEntityKind; id: string }
type Branch = { kind: Exclude<IoEntityKind, 'module'>; id: string; offsets: number[] };
const childrenKind = { cabinet: 'controller', controller: 'station', station: 'module' } as const;
const parentField = { cabinet: 'cabinetId', controller: 'controllerId', station: 'stationId' } as const;
const labels = { cabinet: 'Шкаф', controller: 'ПЛК', station: 'Станция', module: 'Модуль' };
export function PlacementTree({ project, selected, onSelect }: { project: number; selected?: TreeSelection; onSelect: (selection?: TreeSelection) => void }) {
  const client = useQueryClient();
  const [branches, setBranches] = useState<Record<string, Branch>>({});
  const [error, setError] = useState<{ value: unknown; kind: Exclude<IoEntityKind, 'module'>; id: string; more: boolean }>();
  const [loadingKeys, setLoadingKeys] = useState<string[]>([]);
  const roots = useInfiniteQuery({ queryKey: [...projectKey(project), 'io', 'tree', 'cabinet'], initialPageParam: 0,
    queryFn: ({ signal, pageParam }) => api.list(project, 'cabinet', { q: '', limit: 100, offset: pageParam }, signal),
    getNextPageParam: page => page.offset + page.items.length < page.total ? page.offset + page.items.length : undefined });
  const branchPages = Object.entries(branches).flatMap(([key, branch]) => branch.offsets.map(offset => ({ key, branch, offset })));
  const queries = useQueries({ queries: branchPages.map(({ branch, offset }) => ({ queryKey: [...projectKey(project), 'io', 'tree', childrenKind[branch.kind], branch.id, offset], queryFn: ({ signal }: { signal: AbortSignal }) => api.list(project, childrenKind[branch.kind], { q: '', limit: 100, offset, [parentField[branch.kind]]: branch.id }, signal) })) });
  const load = async (kind: Exclude<IoEntityKind, 'module'>, id: string, more = false) => {
    const key = kind + ':' + id;
    if (loadingKeys.includes(key)) return;
    setLoadingKeys(keys => [...keys, key]); setError(undefined);
    try {
      const nextKind = childrenKind[kind], last = branchPages.map((item, index) => ({ ...item, data: queries[index].data })).filter(item => item.key === key).at(-1), offset = more ? last ? last.offset + (last.data?.items.length ?? 0) : 0 : 0;
      await client.fetchQuery({ queryKey: [...projectKey(project), 'io', 'tree', nextKind, id, offset],
        queryFn: ({ signal }) => api.list(project, nextKind, { q: '', limit: 100, offset, [parentField[kind]]: id }, signal) });
      setBranches(current => ({ ...current, [key]: { kind, id, offsets: more ? [...new Set([...(current[key]?.offsets ?? []), offset])] : [0] } }));
    } catch (value) { setError({ value, kind, id, more }); }
    finally { setLoadingKeys(keys => keys.filter(item => item !== key)); }
  };
  const decorate = (nodes: DataNode[]): DataNode[] => nodes.map(node => {
    const key = String(node.key), branch = branches[key];
    if (!branch) return node;
    const {kind, id} = branch, pages = branchPages.map((item, index) => ({ ...item, data: queries[index].data })).filter(item => item.key === key && item.data), total = pages.at(-1)?.data?.total ?? 0, offset = (pages.at(-1)?.offset ?? 0) + (pages.at(-1)?.data?.items.length ?? 0), items = pages.flatMap(item => item.data?.items ?? []).map(row => ({ key: childrenKind[kind] + ':' + row.id, title: labels[childrenKind[kind]] + ' · ' + row.name, isLeaf: childrenKind[kind] === 'module' }));
    return { ...node, children: [...decorate(items), ...(offset < total ? [{ key: key + ':more', selectable: false, isLeaf: true,
      title: <Button size="small" type="link" loading={loadingKeys.includes(key)} onClick={event => { event.stopPropagation(); void load(kind, id, true); }}>Ещё · показано {offset} из {total}</Button> }] : [])] };
  });
  const data = decorate(roots.data?.pages.flatMap(page => page.items.map(row => ({ key: 'cabinet:' + row.id, title: 'Шкаф · ' + row.name, isLeaf: false }))) ?? []);
  return <div className="io-tree"><Typography.Title level={5}>Структура I/O</Typography.Title><Button type="link" onClick={() => onSelect()}>Все каналы проекта</Button>
    {roots.isPending ? <Loading /> : roots.isError ? <QueryError error={roots.error} retry={roots.refetch} /> : !data.length ? <Typography.Paragraph type="secondary">Структура I/O ещё не создана.</Typography.Paragraph> :
      <Tree blockNode treeData={data} selectedKeys={selected ? [selected.kind + ':' + selected.id] : []} loadData={node => {
        const [kind, id] = String(node.key).split(':') as [Exclude<IoEntityKind, 'module'>, string];
        return load(kind, id);
      }} onSelect={(keys) => { if (!keys.length) { onSelect(); return; } const [kind, id] = String(keys[0]).split(':') as [IoEntityKind, string]; onSelect({ kind, id }); }} />}
    {roots.hasNextPage && <Button loading={roots.isFetchingNextPage} onClick={() => { void roots.fetchNextPage(); }}>Ещё шкафы</Button>}
    {queries.map((query, index) => query.isError ? <QueryError key={branchPages[index].key + branchPages[index].offset} error={query.error} retry={query.refetch} /> : null)}
    {error && <QueryError error={error.value} retry={() => load(error.kind, error.id, error.more)} />}
    <Typography.Paragraph type="secondary">Станции сгруппированы по контроллеру. Шкаф физического размещения указан в пути канала.</Typography.Paragraph>
  </div>;
}
