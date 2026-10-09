import ExcelJS from 'exceljs';
import { Sequelize } from 'sequelize';
import { conductorKindLabels, circuitKindLabels, pointKindLabels, wiringExportSchema, type WiringExportInput } from '../contracts/wiring';
import { signalNatureLabels } from '../contracts/signalInstances';
import { WiringExportSnapshot } from './WiringExportSnapshot';

type Row = Record<string, unknown>;
const key = (value: unknown) => String(value);
const nullable = (value: unknown): ExcelJS.CellValue => value == null ? null : typeof value === 'number' ? value : String(value);
function sheet(book: ExcelJS.Workbook, name: string, headers: string[], rows: ExcelJS.CellValue[][]) {
  const page = book.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1, xSplit: 1, showGridLines: false }] });
  page.columns = headers.map(header => ({ header, width: header.startsWith('ID ') ? 38 : header === 'Значение' ? 70 : header === 'Описание' || header === 'Примечание' ? 42 : 26 }));
  page.getRow(1).font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FF101828' } }; page.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F4F7' } }; page.getRow(1).height = 42;
  page.getRow(1).alignment = { wrapText: true, vertical: 'middle', horizontal: 'center' };
  for (const cells of rows) {
    const row = page.addRow(cells); row.font = { name: 'Arial', size: 10, color: { argb: 'FF101828' } }; row.alignment = { vertical: 'top', wrapText: true };
    row.height = Math.min(300, Math.max(30, ...cells.map((value, index) => typeof value === 'string' ? 15 * value.split('\n').reduce((total, line) => total + Math.max(1, Math.ceil(line.length / (page.columns[index].width! - 2))), 0) : 30)));
    row.eachCell(cell => { if (typeof cell.value === 'string') cell.numFmt = '@'; if (cell.value instanceof Date) cell.numFmt = 'dd.mm.yyyy hh:mm'; });
  }
  page.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(1, page.rowCount), column: headers.length } };
  page.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '1:1' };
}

/** Reads current project data; unknown dimensions remain blank and cable UUIDs are never multiplied by circuit membership. */
export class WiringExports {
  readonly source: WiringExportSnapshot;
  constructor(database: Sequelize) { this.source = new WiringExportSnapshot(database); }
  async generate(projectId: number, input: WiringExportInput) {
    input = wiringExportSchema.parse(input);
    return this.source.db.read(projectId, async transaction => {
      const data = await this.source.read(projectId, input, transaction), stamp = new Date(), book = new ExcelJS.Workbook(); book.creator = 'АСУ-Оптимизация'; book.created = stamp;
      const cableMap = new Map(data.cables.map(row => [key(row.id), row])), coreMap = new Map(data.cores.map(row => [key(row.id), row])), pointMap = new Map(data.points.map(row => [key(row.id), row])), stripMap = new Map(data.strips.map(row => [key(row.id), row])), circuitMap = new Map(data.circuits.map(row => [key(row.id), row])), includedConnections = new Set(data.connections.map(row => key(row.id)));
      const coreIds = [...coreMap.keys()], ownerIds = [...new Set(data.points.filter(row => row.kind === 'device').map(row => Number(row.device_id)))], channelIds = [...new Set(data.points.filter(row => row.kind === 'channel').map(row => key(row.channel_id)))], cabinetIds = [...new Set([...data.strips.map(row => row.cabinet_id), ...data.points.filter(row => row.kind === 'junction').map(row => row.cabinet_id)].filter(id => id != null).map(key))];
      const coreConnections = coreIds.length ? await this.source.db.select<{ id: string; core_id: string }>('SELECT id,core_id FROM wire_connections WHERE project_id=:projectId AND core_id IN (:coreIds) ORDER BY id', { projectId, coreIds }, transaction) : [];
      const connectionByCore = new Map(coreConnections.map(row => [row.core_id, row]));
      const devices = ownerIds.length ? await this.source.db.select<{ id: number; label: string }>('SELECT id,posDesignation label FROM device_references WHERE project_id=:projectId AND id IN (:ownerIds)', { projectId, ownerIds }, transaction) : [], ownerNames = new Map(devices.map(row => [row.id, row.label]));
      const channels = channelIds.length ? await this.source.db.select<{ id: string; label: string }>("SELECT c.id,b.name || ' / ' || p.name || ' / ' || s.name || ' / ' || m.name || ' / ' || c.label label FROM io_channels c JOIN io_modules m ON m.project_id=c.project_id AND m.id=c.module_id JOIN io_stations s ON s.project_id=m.project_id AND s.id=m.station_id JOIN io_controllers p ON p.project_id=s.project_id AND p.id=s.controller_id JOIN io_cabinets b ON b.project_id=s.project_id AND b.id=s.cabinet_id WHERE c.project_id=:projectId AND c.id IN (:channelIds)", { projectId, channelIds }, transaction) : [], channelNames = new Map(channels.map(row => [row.id, row.label]));
      const cabinets = cabinetIds.length ? await this.source.db.select<{ id: string; name: string }>('SELECT id,name FROM io_cabinets WHERE project_id=:projectId AND id IN (:cabinetIds)', { projectId, cabinetIds }, transaction) : [], cabinetNames = new Map(cabinets.map(row => [row.id, row.name]));
      const pointName = (id: unknown): string => {
        if (id == null) return 'Не задан';
        const point = pointMap.get(key(id)); if (!point) return 'Вне выбранной области: ' + key(id);
        const owner = point.kind === 'device' ? ownerNames.get(Number(point.device_id)) : point.kind === 'channel' ? channelNames.get(key(point.channel_id)) : point.kind === 'terminal' ? stripMap.get(key(point.strip_id))?.label : point.cabinet_id == null ? 'Соединительная точка' : cabinetNames.get(key(point.cabinet_id));
        return String(owner ?? id) + ' : ' + key(point.label);
      };
      const connectionName = (connection: Row): string => connection.kind === 'core' ? String(cableMap.get(key(coreMap.get(key(connection.core_id))?.cable_id))?.label ?? '') + ' / ' + String(coreMap.get(key(connection.core_id))?.label ?? connection.core_id) : String(connection.label ?? 'Перемычка');
      const circuitsByConnection = new Map<string, string[]>();
      for (const membership of data.memberships) { const rows = circuitsByConnection.get(membership.connection_id) ?? []; rows.push(key(circuitMap.get(membership.circuit_id)?.label)); circuitsByConnection.set(membership.connection_id, rows); }
      const coreCounts = new Map<string, number>(), connectionCounts = new Map<string, number>(), edgesByPoint = new Map<string, Row[]>(), edgeMap = new Map(data.connections.map(row => [key(row.id), row])), linksByCircuit = new Map<string, typeof data.memberships>();
      for (const core of data.cores) { const id = key(core.cable_id); coreCounts.set(id, (coreCounts.get(id) ?? 0) + 1); }
      for (const edge of data.connections) {
        const id = key(coreMap.get(key(edge.core_id))?.cable_id); connectionCounts.set(id, (connectionCounts.get(id) ?? 0) + 1);
        for (const pointId of new Set([edge.from_point_id, edge.to_point_id].filter(value => value != null).map(key))) { const rows = edgesByPoint.get(pointId) ?? []; rows.push(edge); edgesByPoint.set(pointId, rows); }
      }
      for (const membership of data.memberships) { const rows = linksByCircuit.get(membership.circuit_id) ?? []; rows.push(membership); linksByCircuit.set(membership.circuit_id, rows); }
      const outsideByCable = new Map<string, number>();
      for (const connection of coreConnections) if (!includedConnections.has(connection.id)) { const cableId = key(coreMap.get(connection.core_id)?.cable_id); outsideByCable.set(cableId, (outsideByCable.get(cableId) ?? 0) + 1); }
      sheet(book, 'Кабельный журнал', ['ID кабеля', 'Кабель', 'Производитель', 'Артикул', 'Длина, м', 'Источник длины', 'Проводников', 'Соединений в области', 'Соединений вне области', 'Описание'], data.cables.map(row => [key(row.id), key(row.label), nullable(row.manufacturer), nullable(row.article), nullable(row.length_m), nullable(row.length_source), coreCounts.get(key(row.id)) ?? 0, connectionCounts.get(key(row.id)) ?? 0, outsideByCable.get(key(row.id)) ?? 0, nullable(row.description)]));
      sheet(book, 'Проводники', ['ID проводника', 'Кабель', 'Проводник', 'Вид', 'Цвет', 'Сечение, мм²', 'ID соединения', 'Область соединения', 'Описание'], data.cores.map(row => { const connection = connectionByCore.get(key(row.id)); return [key(row.id), key(cableMap.get(key(row.cable_id))?.label), key(row.label), conductorKindLabels[row.kind as keyof typeof conductorKindLabels], nullable(row.color), nullable(row.section_mm2), connection?.id ?? null, !connection ? 'Не подключён' : includedConnections.has(connection.id) ? 'В выбранной области' : 'Вне выбранной области', nullable(row.description)]; }));
      sheet(book, 'Соединения', ['ID соединения', 'Проводник или перемычка', 'Начало', 'Конец', 'ID начала', 'ID конца', 'Общее использование', 'Причина общего использования', 'Цепи в области', 'Описание'], data.connections.map(row => [key(row.id), connectionName(row), pointName(row.from_point_id), pointName(row.to_point_id), nullable(row.from_point_id), nullable(row.to_point_id), row.sharing_kind === 'shared' ? 'Да' : 'Нет', nullable(row.sharing_reason), (circuitsByConnection.get(key(row.id)) ?? []).join('\n'), nullable(row.description)]));
      const terminalRows: ExcelJS.CellValue[][] = [];
      for (const point of data.points.filter(row => row.kind === 'terminal')) {
        const strip = stripMap.get(key(point.strip_id)), edges = edgesByPoint.get(key(point.id)) ?? [];
        for (const edge of edges.length ? edges : [null]) terminalRows.push([key(point.id), nullable(strip?.label), key(point.label), strip?.cabinet_id == null ? null : cabinetNames.get(key(strip.cabinet_id)) ?? null, nullable(strip?.location), edge ? key(edge.id) : null, edge ? connectionName(edge) : 'Нет соединений в области', edge ? pointName(edge.from_point_id === point.id ? edge.to_point_id : edge.from_point_id) : null, nullable(point.description)]);
      }
      sheet(book, 'Клеммный журнал', ['ID точки', 'Клеммник', 'Клемма', 'Шкаф', 'Место установки', 'ID соединения', 'Проводник или перемычка', 'Другой конец', 'Описание'], terminalRows);
      sheet(book, 'Точки подключения', ['ID точки', 'Вид', 'Точка', 'Контакт', 'ID устройства', 'ID канала', 'ID клеммника', 'Описание'], data.points.map(row => [key(row.id), pointKindLabels[row.kind as keyof typeof pointKindLabels], pointName(row.id), key(row.label), nullable(row.device_id), nullable(row.channel_id), nullable(row.strip_id), nullable(row.description)]));
      sheet(book, 'Цепи', ['ID цепи', 'Цепь', 'Назначение', 'ID соединения', 'Проводник или перемычка', 'Незавершённых концов', 'Описание'], data.circuits.flatMap(row => { const links = linksByCircuit.get(key(row.id)) ?? [], edges = edgeMap; return (links.length ? links : [{ connection_id: null }]).map(link => { const edge = link.connection_id == null ? null : edges.get(link.connection_id); return [key(row.id), key(row.label), circuitKindLabels[row.kind as keyof typeof circuitKindLabels], link.connection_id, edge ? connectionName(edge) : null, edge ? Number(edge.from_point_id == null) + Number(edge.to_point_id == null) : null, nullable(row.description)]; }); }));
      const selectedIds = new Set(data.selected.devices.map(row => row.device.id));
      sheet(book, 'Сигналы цепей', ['ID цепи', 'ID экземпляра', 'ID устройства', 'Обозначение', 'Инженерное имя', 'Природа', 'Область устройства'], data.instances.map(row => [row.circuitId, row.id, row.deviceId, row.designation, row.name, signalNatureLabels[row.nature as keyof typeof signalNatureLabels], selectedIds.has(row.deviceId) ? 'В выбранной области' : 'Связанный объект вне выбора']));
      sheet(book, 'Область и примечания', ['Поле', 'Значение'], [['Проект', data.selected.project.name], ['Код', data.selected.project.code], ['Область', JSON.stringify(data.selected.scope)], ['Выбрано устройств', data.selected.devices.length], ['Сформировано (UTC)', stamp], ['Кабелей по UUID', data.cables.length], ['Соединений в области', data.connections.length], ['Незавершённых соединений', data.connections.filter(row => row.from_point_id == null || row.to_point_id == null).length], ['Состав кабелей', 'Включён целиком. Подключения других проводников отмечены вне выбранной области.'], ['Физические пути', 'Полные явно связанные цепи. Общие проводники перечислены один раз; принадлежность цепям дана отдельно.'], ['Неизвестные значения', 'Пустая длина или сечение означает отсутствие данных. Ноль длины сохраняется числом.'], ['Пределы', 'Длина, трасса и допустимость соединений не вычисляются автоматически.'], ['Количество сигналов', 'Экспорт не меняет канонические назначения и количества.']]);
      return { buffer: Buffer.from(await book.xlsx.writeBuffer()), filename: 'wiring-' + data.selected.project.code.replace(/[^A-Za-z0-9_-]/g, '_') + '-' + stamp.toISOString().slice(0, 10) + '.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
    });
  }
}
