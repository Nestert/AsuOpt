import type { WiringTopology, WiringComponent, WiringMissingEnd } from '../contracts/wiring';

export interface PhysicalEdge { id: string; fromPointId: string | null; toPointId: string | null }
/** Unknown ends have distinct vertices. No link is inferred from a label or cable. */
export function wiringTopology(edges: readonly PhysicalEdge[]): WiringTopology {
  const adjacency = new Map<string, { pointId: string | null; edges: Set<string>; neighbours: Set<string>; degree: number }>(), byId = new Map<string, PhysicalEdge>(), missingEnds: WiringMissingEnd[] = [];
  const endpoint = (edge: PhysicalEdge, side: 'from' | 'to') => {
    const pointId = side === 'from' ? edge.fromPointId : edge.toPointId, key = pointId === null ? 'unknown:' + edge.id + ':' + side : 'point:' + pointId;
    if (!adjacency.has(key)) adjacency.set(key, { pointId, edges: new Set(), neighbours: new Set(), degree: 0 });
    if (pointId === null) missingEnds.push({ connectionId: edge.id, side });
    return key;
  };
  for (const edge of [...edges].sort((a, b) => a.id.localeCompare(b.id))) {
    if (byId.has(edge.id)) throw new Error('Duplicate physical connection');
    byId.set(edge.id, edge);
    const from = endpoint(edge, 'from'), to = endpoint(edge, 'to'), first = adjacency.get(from)!, second = adjacency.get(to)!;
    first.degree++; second.degree++; first.edges.add(edge.id); second.edges.add(edge.id); first.neighbours.add(to); second.neighbours.add(from);
  }
  const visited = new Set<string>(), components: WiringComponent[] = [];
  for (const start of adjacency.keys()) {
    if (visited.has(start)) continue;
    const queue = [start], pointIds: string[] = [], connectionIds = new Set<string>(); visited.add(start);
    for (let index = 0; index < queue.length; index++) {
      const vertex = adjacency.get(queue[index])!; if (vertex.pointId !== null) pointIds.push(vertex.pointId);
      for (const id of vertex.edges) connectionIds.add(id);
      for (const neighbour of vertex.neighbours) if (!visited.has(neighbour)) { visited.add(neighbour); queue.push(neighbour); }
    }
    const ids = [...connectionIds].sort(), componentMissing: WiringMissingEnd[] = [];
    for (const id of ids) { const edge = byId.get(id)!; if (edge.fromPointId === null) componentMissing.push({ connectionId: id, side: 'from' }); if (edge.toPointId === null) componentMissing.push({ connectionId: id, side: 'to' }); }
    components.push({ pointIds: pointIds.sort(), connectionIds: ids, missingEnds: componentMissing, cyclic: connectionIds.size >= queue.length });
  }
  return { components, branches: [...adjacency.values()].filter(vertex => vertex.pointId !== null && vertex.degree > 2).map(vertex => ({ pointId: vertex.pointId!, degree: vertex.degree })).sort((a, b) => a.pointId.localeCompare(b.pointId)), missingEnds };
}

/** BFS uses only fully known edges in one circuit, with stable ordering. */
export function wiringPath(edges: readonly PhysicalEdge[], start: string, end: string): { pointIds: string[]; connectionIds: string[] } | null {
  const adjacency = new Map<string, { id: string; to: string }[]>();
  for (const edge of [...edges].sort((a, b) => a.id.localeCompare(b.id))) {
    if (edge.fromPointId === null || edge.toPointId === null) continue;
    for (const [from, to] of [[edge.fromPointId, edge.toPointId], [edge.toPointId, edge.fromPointId]]) {
      const entries = adjacency.get(from) ?? []; entries.push({ id: edge.id, to }); adjacency.set(from, entries);
    }
  }
  if (!adjacency.has(start) || !adjacency.has(end)) return null;
  const queue = [start], previous = new Map<string, { point: string; edge: string } | null>([[start, null]]);
  for (let index = 0; index < queue.length && !previous.has(end); index++) for (const neighbour of adjacency.get(queue[index]) ?? []) {
    if (!previous.has(neighbour.to)) { previous.set(neighbour.to, { point: queue[index], edge: neighbour.id }); queue.push(neighbour.to); }
  }
  if (!previous.has(end)) return null;
  const pointIds = [end], connectionIds: string[] = []; let current = end;
  while (previous.get(current)) { const step = previous.get(current)!; connectionIds.push(step.edge); pointIds.push(step.point); current = step.point; }
  return { pointIds: pointIds.reverse(), connectionIds: connectionIds.reverse() };
}
