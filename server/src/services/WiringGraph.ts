import { Sequelize, Transaction } from 'sequelize';
import { ApiError } from '../errors/ApiError';
import type { WiringCircuitGraph, WiringInstanceGraph, WiringPointDto, WiringSignalPath } from '../contracts/wiring';
import { WiringDatabase } from './WiringDatabase';
import { WiringReader } from './WiringReader';
import { wiringPath, wiringTopology } from './wiringTopology';
import { engineeringHash } from './EngineeringOperations';

/** Graphs describe explicit circuit membership; unrelated circuits never bridge a path. */
export class WiringGraph {
  readonly db: WiringDatabase;
  readonly reader: WiringReader;
  constructor(database: Sequelize) { this.db = new WiringDatabase(database); this.reader = new WiringReader(database); }
  circuit(projectId: number, id: string): Promise<WiringCircuitGraph> { return this.db.read(projectId, transaction => this.circuitIn(projectId, id, transaction)); }
  async circuitIn(projectId: number, id: string, transaction: Transaction): Promise<WiringCircuitGraph> {
    const [size] = await this.db.select<{ total: number }>('SELECT COUNT(*) total FROM wire_circuit_connections WHERE project_id=:projectId AND circuit_id=:id', { projectId, id }, transaction);
    if (size.total > 5000) throw new ApiError(422, 'WIRING_GRAPH_TOO_LARGE', 'В цепи слишком много соединений для одного графа');
    const circuit = await this.reader.dto(projectId, 'circuit', id, transaction);
    const connections = [], points = new Map<string, WiringPointDto>();
    for (const connectionId of circuit.connectionIds) {
      const connection = await this.reader.dto(projectId, 'connection', connectionId, transaction); connections.push(connection);
      for (const point of [connection.from, connection.to]) if (point !== null) points.set(point.id, point);
    }
    return { projectId, circuit, connections, points: [...points.values()].sort((a, b) => a.id.localeCompare(b.id)), topology: wiringTopology(connections) };
  }
  instance(projectId: number, id: string): Promise<WiringInstanceGraph> {
    return this.db.read(projectId, transaction => this.instanceIn(projectId, id, transaction));
  }
  async instanceIn(projectId: number, id: string, transaction: Transaction, circuitCache?: ReadonlyMap<string, WiringCircuitGraph>): Promise<WiringInstanceGraph> {
      const [instance] = await this.db.select<{ id: string; device_id: number; nature: WiringInstanceGraph['nature']; updated_at: string }>('SELECT id,device_id,nature,updated_at FROM signal_instances WHERE project_id=:projectId AND id=:id', { projectId, id }, transaction);
      if (!instance) throw new ApiError(404, 'WIRING_INSTANCE_NOT_FOUND', 'Экземпляр сигнала не найден в проекте');
      const [assignment] = await this.db.select<{ channel_id: string; updated_at: string }>('SELECT channel_id,updated_at FROM io_assignments WHERE project_id=:projectId AND instance_id=:id', { projectId, id }, transaction);
      const refs = await this.db.select<{ circuit_id: string; edges: number }>('SELECT m.circuit_id,(SELECT COUNT(*) FROM wire_circuit_connections c WHERE c.project_id=m.project_id AND c.circuit_id=m.circuit_id) edges FROM wire_circuit_instances m WHERE m.project_id=:projectId AND m.instance_id=:id ORDER BY m.circuit_id', { projectId, id }, transaction);
      if (refs.length > 100 || refs.reduce((total, ref) => total + ref.edges, 0) > 10000) throw new ApiError(422, 'WIRING_GRAPH_TOO_LARGE', 'Слишком много цепей или связей для одного графа экземпляра. Откройте отдельную цепь');
      const circuits: WiringCircuitGraph[] = [], paths: WiringSignalPath[] = [];
      for (const ref of refs) circuits.push(circuitCache?.get(ref.circuit_id) ?? await this.circuitIn(projectId, ref.circuit_id, transaction));
      let candidates = 0, pathElements = 0, missingSignalPart = false;
      const signalCircuits = circuits.filter(graph => graph.circuit.kind === 'signal');
      for (const graph of signalCircuits) {
        const sources = graph.points.filter((point): point is WiringPointDto & { kind: 'device'; deviceId: number } => point.kind === 'device' && point.deviceId === instance.device_id);
        const channels = graph.points.filter((point): point is WiringPointDto & { kind: 'channel'; channelId: string } => point.kind === 'channel');
        candidates += sources.length * channels.length;
        if (candidates > 10000) throw new ApiError(422, 'WIRING_GRAPH_TOO_LARGE', 'Слишком много пар контактов для проверки пути');
        if (!sources.length || !channels.length || graph.topology.missingEnds.length) missingSignalPart = true;
        for (const component of graph.topology.components) if (!sources.some(point => component.pointIds.includes(point.id)) || !channels.some(point => component.pointIds.includes(point.id))) missingSignalPart = true;
        for (const from of sources) for (const to of channels) {
          const path = wiringPath(graph.connections, from.id, to.id);
          if (path) {
            pathElements += path.pointIds.length + path.connectionIds.length;
            if (pathElements > 20000) throw new ApiError(422, 'WIRING_GRAPH_TOO_LARGE', 'Слишком много участков путей для одного ответа. Откройте отдельную цепь');
            paths.push({ circuitId: graph.circuit.id, fromPointId: from.id, toPointId: to.id, channelId: to.channelId, ...path });
          }
        }
      }
      const reachedChannels = new Set(paths.map(path => path.channelId));
      let status: WiringInstanceGraph['status'], explanation: string[];
      if (instance.nature === 'unclassified') { status = 'unclassified'; explanation = ['Природа экземпляра не определена. Отсутствие физического канала нельзя считать допустимым до классификации.']; }
      else if (instance.nature !== 'physical') { status = 'not_required'; explanation = ['Для сетевого или логического экземпляра физическое назначение I/O не требуется. Введённые цепи показаны отдельно.']; }
      else if (!assignment) { status = 'unassigned'; explanation = ['Физический канал I/O не назначен. Введённая проводка не занимает канал автоматически.']; }
      else if (!signalCircuits.length) { status = 'no_wiring'; explanation = ['Для экземпляра не задана сигнальная цепь. Цепи питания и экрана не подменяют путь сигнала.']; }
      else if ([...reachedChannels].some(channelId => channelId !== assignment.channel_id)) { status = 'mismatch'; explanation = ['Сигнальная цепь достигает другого физического канала. Назначение I/O и проводка требуют сверки.']; }
      else if (!reachedChannels.has(assignment.channel_id) || missingSignalPart) { status = 'incomplete'; explanation = ['Полный путь сигнальной цепи от устройства к назначенному каналу не подтверждён: проверьте отсутствующие концы и отдельные участки.']; }
      else { status = 'matches'; explanation = ['Введённые сигнальные цепи достигают назначенного канала. Путь подтверждён только указанными физическими соединениями.']; }
      if (circuits.some(graph => graph.topology.branches.length)) explanation.push('В графе есть ответвления; допустимость нескольких проводов на контакте проверяется по оборудованию.');
      if (circuits.some(graph => graph.topology.components.some(component => component.cyclic))) explanation.push('В графе есть замкнутые участки. Показанный путь не заменяет электрическую проверку схемы.');
      if (circuits.some(graph => graph.circuit.kind !== 'signal' && graph.topology.missingEnds.length)) explanation.push('В цепях питания или экрана есть незавершённые концы.');
      const result = { projectId, instanceId: id, deviceId: instance.device_id, nature: instance.nature, assignedChannelId: assignment?.channel_id ?? null, assignedUpdatedAt: assignment?.updated_at ?? null, circuits, paths, status, explanation };
      return { ...result, fingerprint: engineeringHash({ instance, assignment: assignment ?? null, result }) };
  }
}
