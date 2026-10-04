import { useState } from 'react';
import { Button, Tree } from 'antd';
import type { DataNode } from 'antd/es/tree';
import { useQueries, useQuery } from '@tanstack/react-query';
import type { DeviceFacet, DeviceFacetGroup } from '../../../../server/src/contracts/deviceFilters';
import { projectKey, workspaceApi } from '../../workspace/api';
import { Loading, NoData, QueryError } from '../../workspace/QueryState';

const keyOf = (group: DeviceFacetGroup) => `facet:${JSON.stringify([group.field, group.value])}`;
export default function FacetTreePanel({ projectId, field, selectedId, onOpen, onFilter }: { projectId: number; field: DeviceFacet['field']; selectedId?: number; onOpen: (id: number) => void; onFilter: (values: { facet: string }) => void }) {
  const groups = useQuery({ queryKey: [...projectKey(projectId), 'facets', field], queryFn: ({ signal }) => workspaceApi.facets(projectId, field, signal) });
  const [expanded, setExpanded] = useState<React.Key[]>([]), [pages, setPages] = useState<Record<string, number>>({});
  const requests = (groups.data ?? []).filter(group => expanded.includes(keyOf(group))).flatMap(group => Array.from({ length: (pages[keyOf(group)] ?? 0) + 1 }, (_, page) => ({ group, page })));
  const queries = useQueries({ queries: requests.map(({ group, page }) => ({ queryKey: [...projectKey(projectId), 'facet-tree', field, group.value, page], queryFn: ({ signal }: { signal: AbortSignal }) => workspaceApi.list(projectId, { facet: { field, value: group.value }, limit: 100, offset: page * 100, sort: 'posDesignation' }, signal) })) });
  if (groups.isPending) return <Loading />;
  if (groups.isError) return <QueryError error={groups.error} retry={groups.refetch} />;
  if (!groups.data.length) return <NoData description="Устройств пока нет" />;
  const data: DataNode[] = groups.data.map(group => {
    const key = keyOf(group), results = requests.map((request, index) => ({ ...request, result: queries[index] })).filter(request => keyOf(request.group) === key);
    const children: DataNode[] = results.flatMap(({ result }) => (result.data?.items ?? []).map(device => ({ key: `device:${device.id}`, title: <span className="tree-leaf" title={device.description ?? undefined}>{device.posDesignation}</span>, isLeaf: true })));
    const loading = !results.length || results.some(({ result }) => result.isPending), failed = results.find(({ result }) => result.isError);
    if (loading) children.push({ key: `loading:${key}`, title: 'Загрузка…', selectable: false, isLeaf: true });
    if (failed) children.push({ key: `error:${key}`, title: <Button onClick={() => { void failed.result.refetch(); }}>Повторить</Button>, selectable: false, isLeaf: true });
    const count = children.filter(node => String(node.key).startsWith('device:')).length;
    if (!loading && !failed && count < group.count) children.push({ key: `more:${key}`, title: <Button type="link" onClick={event => { event.stopPropagation(); setPages(current => ({ ...current, [key]: (current[key] ?? 0) + 1 })); }}>Ещё 100 · {count} / {group.count}</Button>, selectable: false, isLeaf: true });
    return { key, title: <span className="tree-title"><span className="tree-label" title={group.value ?? 'Не заполнено'}>{group.value ?? 'Не заполнено'}</span><span className="quiet-count">{group.count}</span></span>, children };
  });
  return <Tree blockNode showLine={{ showLeafIcon: false }} expandedKeys={expanded} onExpand={setExpanded} treeData={data} selectedKeys={selectedId ? [`device:${selectedId}`] : []} onSelect={(_, { node }) => {
    const key = String(node.key);
    if (key.startsWith('device:')) onOpen(Number(key.slice(7)));
    else if (key.startsWith('facet:')) { const [groupField, value] = JSON.parse(key.slice(6)) as [DeviceFacet['field'], string | null]; onFilter({ facet: JSON.stringify({ field: groupField, value }) }); }
  }} />;
}
