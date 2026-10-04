import { useLayoutEffect, useRef, useState } from 'react';
import { Button, Select, Tree, Typography } from 'antd';
import type { DataNode } from 'antd/es/tree';
import { useQueries, useQuery } from '@tanstack/react-query';
import { projectKey, workspaceApi, type DeviceGroup } from '../../workspace/api';
import { Loading, NoData, QueryError } from '../../workspace/QueryState';
import { useSearchParams } from 'react-router-dom';
import { deviceFacetFieldSchema, deviceFacetLabels } from '../../../../server/src/contracts/deviceFilters';
import FacetTreePanel from './FacetTreePanel';
const groupKey = (group: DeviceGroup) => `type:${JSON.stringify([group.systemCode, group.deviceType])}`;
export default function DeviceTreePanel({ projectId, selectedId, onOpen, onFilter }: { projectId: number; selectedId?: number; onOpen: (id: number) => void; onFilter: (group: { systemCode?: string; noSystem?: string; deviceType?: string; facet?: string }) => void }) {
  const [url, setUrl] = useSearchParams(), grouping = deviceFacetFieldSchema.safeParse(url.get('groupBy'));
  const groupSelector = <Select aria-label="Группировка дерева" className="full-width" value={grouping.success ? grouping.data : 'system'} options={[{ value: 'system', label: 'Системы и типы' }, ...Object.entries(deviceFacetLabels).map(([value, label]) => ({ value, label }))]} onChange={value => { const next = new URLSearchParams(url); if (value === 'system') next.delete('groupBy'); else next.set('groupBy', value); setUrl(next); }} />;
  const groups = useQuery({ queryKey: [...projectKey(projectId), 'groups'], queryFn: ({ signal }) => workspaceApi.groups(projectId, signal), enabled: !grouping.success });
  const panelRef = useRef<HTMLDivElement>(null); const [panelWidth, setPanelWidth] = useState(224);
  useLayoutEffect(() => { const panel = panelRef.current; if (!panel) return; const observer = new ResizeObserver(() => setPanelWidth(panel.clientWidth)); observer.observe(panel); setPanelWidth(panel.clientWidth); return () => observer.disconnect(); }, [groups.isSuccess]);
  const [expanded, setExpanded] = useState<React.Key[]>();
  const [pages, setPages] = useState<Record<string, number>>({});
  const active = (groups.data ?? []).filter((group) => expanded?.includes(groupKey(group)));
  const requests = active.flatMap((group) => Array.from({ length: (pages[groupKey(group)] ?? 0) + 1 }, (_, page) => ({ group, page })));
  const queries = useQueries({ queries: requests.map(({ group, page }) => ({ queryKey: [...projectKey(projectId), 'tree', groupKey(group), page], queryFn: ({ signal }: { signal: AbortSignal }) => workspaceApi.list(projectId, { limit: 100, offset: page * 100, sort: 'posDesignation', deviceType: group.deviceType, ...(group.systemCode === null ? { noSystem: true } : { systemCode: group.systemCode }) }, signal) })) });
  if (grouping.success) return <div className="tree-panel" ref={panelRef}><div className="panel-heading"><Typography.Text strong>Структура проекта</Typography.Text><Button type="link" size="small" onClick={() => onFilter({})}>Все</Button></div>{groupSelector}<FacetTreePanel key={grouping.data} projectId={projectId} field={grouping.data} selectedId={selectedId} onOpen={onOpen} onFilter={onFilter} /></div>;
  if (groups.isPending) return <Loading />;
  if (groups.isError) return <QueryError error={groups.error} retry={groups.refetch} />;
  if (!groups.data.length) return <NoData description="Устройств пока нет" />;
  const systems = new Map<string | null, DeviceGroup[]>();
  for (const group of groups.data) systems.set(group.systemCode, [...(systems.get(group.systemCode) ?? []), group]);
  const data: DataNode[] = [...systems].map(([system, types]) => ({ key: `system:${JSON.stringify(system)}`, title: <span className="tree-title" style={{ maxWidth: panelWidth - 52 }}><span className="tree-label">{system ?? 'Без системы'}</span> <span className="quiet-count">{types.reduce((sum, item) => sum + item.count, 0)}</span></span>, children: types.map((group) => {
    const key = groupKey(group);
    const positions = requests.map((request, index) => ({ ...request, result: queries[index] })).filter((item) => groupKey(item.group) === key);
    const children: DataNode[] = positions.flatMap(({ result }) => (result.data?.items ?? []).map((item) => ({ key: `device:${item.id}`, title: <span className="tree-leaf" style={{ maxWidth: panelWidth - 90 }} title={`${item.posDesignation} · ${item.description ?? ''}`}>{item.posDesignation}</span>, isLeaf: true })));
    const pending = positions.some(({ result }) => result.isPending);
    const failed = positions.find(({ result }) => result.isError);
    if (pending || !positions.length) children.push({ key: `loading:${key}`, title: 'Загрузка…', selectable: false, isLeaf: true });
    if (failed) children.push({ key: `error:${key}`, title: <Button size="small" onClick={() => { void failed.result.refetch(); }}>Повторить загрузку</Button>, selectable: false, isLeaf: true });
    const count = children.filter((node) => String(node.key).startsWith('device:')).length;
    if (positions.length && !pending && !failed && count < group.count) children.push({ key: `more:${key}`, title: <Button type="link" size="small" onClick={(event) => { event.stopPropagation(); setPages((value) => ({ ...value, [key]: (value[key] ?? 0) + 1 })); }}>Ещё 100 · {count} / {group.count}</Button>, selectable: false, isLeaf: true });
    return { key, title: <span className="tree-title" style={{ maxWidth: panelWidth - 78 }} title={group.deviceType}><span className="tree-label">{group.deviceType}</span> <span className="quiet-count">{group.count}</span></span>, children };
  }) }));
  return <div className="tree-panel" ref={panelRef}><div className="panel-heading"><Typography.Text strong>Структура проекта</Typography.Text><Button type="link" size="small" onClick={() => onFilter({})}>Все</Button></div>{groupSelector}<Tree blockNode showLine={{ showLeafIcon: false }} treeData={data} expandedKeys={expanded ?? [...systems.keys()].map((system) => `system:${JSON.stringify(system)}`)} onExpand={setExpanded} selectedKeys={selectedId ? [`device:${selectedId}`] : []} onSelect={(_, { node }) => {
    const key = String(node.key);
    if (key.startsWith('device:')) onOpen(Number(key.slice(7)));
    else if (key.startsWith('type:')) { const [systemCode, deviceType] = JSON.parse(key.slice(5)) as [string | null, string]; onFilter({ ...(systemCode === null ? { noSystem: 'true' } : { systemCode }), deviceType }); }
    else if (key.startsWith('system:')) { const code = JSON.parse(key.slice(7)) as string | null; onFilter(code === null ? { noSystem: 'true' } : { systemCode: code }); }
  }} /></div>;
}
