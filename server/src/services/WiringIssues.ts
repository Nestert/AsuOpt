import { Sequelize } from 'sequelize';
import { ApiError } from '../errors/ApiError';
import { wiringIssuesSchema, type WiringCircuitGraph, type WiringIssue, type WiringIssuesInput, type WiringIssuesPage, type WiringInstanceGraph } from '../contracts/wiring';
import { WiringDatabase } from './WiringDatabase';
import { WiringGraph } from './WiringGraph';
import { engineeringHash } from './EngineeringOperations';

const tooLarge = () => new ApiError(422, 'WIRING_ISSUES_TOO_LARGE', 'Слишком большая область проверки проводки. Уточните устройство, экземпляр или цепь');
/** Observations of entered wiring, not an electrical safety certificate. No data is repaired. */
export class WiringIssues {
  readonly db: WiringDatabase;
  readonly graph: WiringGraph;
  constructor(database: Sequelize) { this.db = new WiringDatabase(database); this.graph = new WiringGraph(database); }
  async list(projectId: number, input: WiringIssuesInput): Promise<WiringIssuesPage> {
    input = wiringIssuesSchema.parse(input);
    return this.db.read(projectId, async transaction => {
      const values = { projectId, ...input };
      if (input.circuitId) await this.db.row(projectId, 'circuit', input.circuitId, transaction);
      if (input.instanceId && !(await this.db.select('SELECT id FROM signal_instances WHERE project_id=:projectId AND id=:instanceId', values, transaction)).length)
        throw new ApiError(404, 'WIRING_INSTANCE_NOT_FOUND', 'Экземпляр сигнала не найден в проекте');
      if (input.deviceId && !(await this.db.select('SELECT id FROM device_references WHERE project_id=:projectId AND id=:deviceId', values, transaction)).length)
        throw new ApiError(404, 'WIRING_OWNER_NOT_FOUND', 'Устройство не найдено в проекте');
      const instanceWhere = 'i.project_id=:projectId' + (input.instanceId ? ' AND i.id=:instanceId' : '') + (input.deviceId ? ' AND i.device_id=:deviceId' : '') +
        (input.circuitId ? ' AND EXISTS(SELECT 1 FROM wire_circuit_instances m WHERE m.project_id=i.project_id AND m.instance_id=i.id AND m.circuit_id=:circuitId)' : '');
      const instances = await this.db.select<{ id: string; device_id: number }>('SELECT i.id,i.device_id FROM signal_instances i WHERE ' + instanceWhere + ' ORDER BY i.id LIMIT 101', values, transaction);
      if (instances.length > 100) throw tooLarge();
      const memberFilter = 'EXISTS(SELECT 1 FROM wire_circuit_instances m JOIN signal_instances i ON i.project_id=m.project_id AND i.id=m.instance_id WHERE m.project_id=c.project_id AND m.circuit_id=c.id' + (input.instanceId ? ' AND i.id=:instanceId' : '') + (input.deviceId ? ' AND i.device_id=:deviceId' : '') + ')';
      const contactFilter = 'EXISTS(SELECT 1 FROM wire_circuit_connections m JOIN wire_connections e ON e.project_id=m.project_id AND e.id=m.connection_id JOIN wire_points p ON p.project_id=e.project_id AND (p.id=e.from_point_id OR p.id=e.to_point_id) WHERE m.project_id=c.project_id AND m.circuit_id=c.id AND p.device_id=:deviceId)';
      const circuitWhere = 'c.project_id=:projectId' + (input.circuitId ? ' AND c.id=:circuitId' : '') +
        (input.instanceId || input.deviceId ? ' AND (' + memberFilter + (input.deviceId && !input.instanceId ? ' OR ' + contactFilter : '') + ')' : '');
      const circuitIds = await this.db.select<{ id: string }>('SELECT c.id FROM wire_circuits c WHERE ' + circuitWhere + ' ORDER BY c.id LIMIT 101', values, transaction);
      const scopeIds = circuitIds.map(row => row.id), instanceIds = instances.map(row => row.id);
      // Include every circuit of selected instances: a second path can expose a different physical channel.
      if (instanceIds.length) {
        const related = await this.db.select<{ id: string }>('SELECT DISTINCT circuit_id id FROM wire_circuit_instances WHERE project_id=:projectId AND instance_id IN (:instanceIds) ORDER BY circuit_id LIMIT 101', { projectId, instanceIds }, transaction);
        for (const row of related) if (!circuitIds.some(item => item.id === row.id)) circuitIds.push(row);
      }
      if (circuitIds.length > 100) throw tooLarge();
      const contextIds = circuitIds.map(row => row.id).sort();
      if (contextIds.length) {
        const [size] = await this.db.select<{ edges: number; members: number }>('SELECT (SELECT COUNT(*) FROM wire_circuit_connections WHERE project_id=:projectId AND circuit_id IN (:contextIds)) edges,(SELECT COUNT(*) FROM wire_circuit_instances WHERE project_id=:projectId AND circuit_id IN (:contextIds)) members', { projectId, contextIds }, transaction);
        if (size.edges > 10000 || size.members > 10000) throw tooLarge();
      }
      const cache = new Map<string, WiringCircuitGraph>(), instanceGraphs: WiringInstanceGraph[] = [];
      try {
        for (const id of contextIds) cache.set(id, await this.graph.circuitIn(projectId, id, transaction));
        let candidates = 0;
        for (const instance of instances) for (const item of cache.values()) if (item.circuit.kind === 'signal' && item.circuit.instanceIds.includes(instance.id)) {
          candidates += item.points.filter(point => point.kind === 'device' && point.deviceId === instance.device_id).length * item.points.filter(point => point.kind === 'channel').length;
        }
        if (candidates > 20000) throw tooLarge();
        let pathElements = 0;
        for (const instance of instances) {
          const item = await this.graph.instanceIn(projectId, instance.id, transaction, cache);
          pathElements += item.paths.reduce((total, path) => total + path.pointIds.length + path.connectionIds.length, 0);
          if (pathElements > 20000) throw tooLarge();
          instanceGraphs.push(item);
        }
      } catch (error) { if (error instanceof ApiError && error.code === 'WIRING_GRAPH_TOO_LARGE') throw tooLarge(); throw error; }
      const connectionIds = [...new Set([...cache.values()].flatMap(item => item.circuit.connectionIds))].sort();
      const memberships = connectionIds.length ? await this.db.select<{ connectionId: string; circuitId: string; label: string }>('SELECT m.connection_id connectionId,m.circuit_id circuitId,c.label FROM wire_circuit_connections m JOIN wire_circuits c ON c.project_id=m.project_id AND c.id=m.circuit_id WHERE m.project_id=:projectId AND m.connection_id IN (:connectionIds) ORDER BY m.connection_id,m.circuit_id LIMIT 10001', { projectId, connectionIds }, transaction) : [];
      if (memberships.length > 10000) throw tooLarge();
      const membershipsByConnection = new Map<string, typeof memberships>();
      for (const membership of memberships) { const refs = membershipsByConnection.get(membership.connectionId) ?? []; refs.push(membership); membershipsByConnection.set(membership.connectionId, refs); }
      const issues: WiringIssue[] = [], issueIds = new Set<string>();
      const add = (code: WiringIssue['code'], severity: WiringIssue['severity'], target: WiringIssue['target'], message: string, circuits: string[], relatedInstances: string[], labels: string[], discriminator = '') => {
        const circuitIds = [...new Set(circuits)].sort(), instanceIds = [...new Set(relatedInstances)].sort();
        const id = engineeringHash({ code, target, discriminator });
        if (!issueIds.has(id)) { issueIds.add(id); issues.push({ id, code, severity, target, message, circuitIds, instanceIds, labels: [...new Set(labels)].sort() }); }
      };
      const selected = scopeIds.map(id => cache.get(id)!);
      const connectionRefs = new Map<string, WiringCircuitGraph[]>();
      for (const item of selected) for (const edge of item.connections) { const refs = connectionRefs.get(edge.id) ?? []; refs.push(item); connectionRefs.set(edge.id, refs); }
      for (const [id, refs] of connectionRefs) {
        const edge = refs[0].connections.find(edge => edge.id === id)!;
        const circuits = refs.map(item => item.circuit.id), members = refs.flatMap(item => item.circuit.instanceIds), labels = refs.map(item => item.circuit.label).concat(edge.cableLabel ?? '', edge.coreLabel ?? '', edge.kind === 'jumper' ? edge.label ?? '' : '');
        for (const side of ['from', 'to'] as const) if (edge[side] === null) add('MISSING_END', 'warning', { kind: 'connection', id }, side === 'from' ? 'Начало соединения не указано.' : 'Конец соединения не указан.', circuits, members, labels, side);
        if (edge.circuits > 1) {
          const allRefs = membershipsByConnection.get(id)!;
          add(edge.sharing.kind === 'shared' ? 'SHARED_CONNECTION' : 'EXCLUSIVE_REUSED', edge.sharing.kind === 'shared' ? 'info' : 'error', { kind: 'connection', id }, edge.sharing.kind === 'shared' ? 'Проводник явно используется в нескольких цепях. Проверьте общую функцию и оборудование.' : 'Проводник входит в несколько цепей без разрешения общего использования.', allRefs.map(ref => ref.circuitId), members, labels.concat(allRefs.map(ref => ref.label)));
        }
      }
      for (const item of selected) {
        const refs = [item.circuit.id], members = item.circuit.instanceIds, labels = [item.circuit.label];
        if (!item.connections.length) add('EMPTY_CIRCUIT', 'warning', { kind: 'circuit', id: item.circuit.id }, 'В цепи нет физических соединений.', refs, members, labels);
        for (const branch of item.topology.branches) add('BRANCH', 'warning', { kind: 'point', id: branch.pointId }, 'В цепи есть ответвление. Допустимость нескольких проводов на контакте проверьте по оборудованию.', refs, members, labels, item.circuit.id);
        for (const [index, component] of item.topology.components.entries()) if (component.cyclic) add('CYCLE', 'warning', { kind: 'circuit', id: item.circuit.id }, 'В цепи есть замкнутый участок. Требуется проверка электрической схемы.', refs, members, labels, String(index));
      }
      const statuses: Partial<Record<WiringInstanceGraph['status'], { code: WiringIssue['code']; severity: WiringIssue['severity'] }>> = {
        unclassified: { code: 'INSTANCE_UNCLASSIFIED', severity: 'warning' }, unassigned: { code: 'INSTANCE_UNASSIGNED', severity: 'warning' },
        no_wiring: { code: 'SIGNAL_WIRING_MISSING', severity: 'warning' }, incomplete: { code: 'SIGNAL_PATH_INCOMPLETE', severity: 'warning' }, mismatch: { code: 'IO_WIRING_MISMATCH', severity: 'error' },
      };
      for (const item of instanceGraphs) {
        const target = { kind: 'instance' as const, id: item.instanceId }, refs = item.circuits.map(graph => graph.circuit.id), labels = item.circuits.map(graph => graph.circuit.label), status = statuses[item.status];
        if (status) add(status.code, status.severity, target, item.explanation[0], refs, [item.instanceId], labels);
        for (const graph of item.circuits) if (graph.circuit.kind === 'signal' && !graph.points.some(point => point.kind === 'device' && point.deviceId === item.deviceId))
          add('DEVICE_CONTACT_MISSING', 'warning', target, 'В сигнальной цепи нет контакта собственного устройства экземпляра.', [graph.circuit.id], [item.instanceId], [graph.circuit.label], graph.circuit.id);
      }
      const rank = { error: 0, warning: 1, info: 2 };
      issues.sort((a, b) => rank[a.severity] - rank[b.severity] || a.code.localeCompare(b.code) || a.id.localeCompare(b.id));
      const fingerprint = engineeringHash({ projectId, scope: { circuitId: input.circuitId ?? null, instanceId: input.instanceId ?? null, deviceId: input.deviceId ?? null }, circuits: [...cache.values()], memberships, instances: instanceGraphs });
      const q = input.q.toLocaleLowerCase('ru'), filtered = issues.filter(item => [item.code, item.message, item.target.id, ...item.labels].some(value => value.toLocaleLowerCase('ru').includes(q)));
      return { items: filtered.slice(input.offset, input.offset + input.limit), total: filtered.length, limit: input.limit, offset: input.offset, fingerprint, generatedAt: new Date().toISOString(), context: { circuits: cache.size, instances: instanceGraphs.length } };
    });
  }
}
