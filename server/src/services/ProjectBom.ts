import { createHash } from 'crypto';
import { QueryTypes, Sequelize, Transaction } from 'sequelize';
import { bomKindLabels, bomKinds, type BomFilter, type BomKind, type BomLine, type BomListInput, type BomPage, type BomProject, type BomSnapshot, type BomSource, type BomUnit } from '../contracts/bom';
import { moduleDefinitionSchema } from '../contracts/ioPlacement';
import { ApiError } from '../errors/ApiError';

const maxSources = 30000;
const assumptions = [
  'Спецификация построена по текущим данным проекта; запас, цены и дополнительные материалы в этот расчёт не входят.',
  'Группировка требует заполненных производителя и артикула. Разные записанные исполнения не объединяются. Неидентифицированные изделия показаны отдельными позициями.',
  'Физический кабель учитывается один раз по ID. Жилы и цепи не увеличивают длину. Неизвестная длина оставляет итоговое количество пустым; известная часть показана отдельно.',
  'Шкафы, клеммники и клеммы без артикула перечислены как записанные позиции. Вложенные изделия считаются самостоятельными позициями; готовность комплекта к закупке не проверялась.',
  'Фитинги включены только для ЗРА с явно введённым положительным количеством; тип и артикул по количеству не выводятся.',
  'Имя модели без производителя и артикула не подтверждает тождество изделий. Денежная оценка не рассчитана.',
];
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const tidy = (value: string | null) => value?.trim() || null;
const compare = (left: string, right: string) => left.localeCompare(right, 'ru') || (left < right ? -1 : left > right ? 1 : 0);
const terms = (value: string) => value.trim().toLocaleLowerCase('ru-RU');

type Row = { id: string; designation: string; name: string; manufacturer: string | null; article: string | null; model: string | null; quantity: number | null; basis: string | null };
type Source = Row & { kind: BomKind; unit?: BomUnit; variant?: unknown; execution?: string | null };
type Hardware = { id: string; designation: string; name: string; model: string | null };
type Device = { id: number; designation: string; name: string; category: string; manufacturer: string | null; article: string | null; ex: string | null; parameterEx: string | null; scale: string | null; limits: string | null; power: string | null; measuringUnit: string | null; design: string | null; valve: string | null; actuator: string | null; dn: string | null; pn: string | null; fittings: number | null };
type Cable = { id: string; label: string; manufacturer: string | null; article: string | null; length_m: number | null; length_source: string | null };
type Core = { cable_id: string; kind: string; color: string | null; section_mm2: number | null; count: number };
const coreLabels: Record<string, string> = { core: 'жила', screen: 'экран', drain: 'дренаж' };
const executionLabel = (fields: readonly (readonly [string, string | null])[]) => fields
  .filter(([, value]) => value !== null).map(([label, value]) => label + ': ' + value).join('; ') || null;

function group(inputs: Source[]): BomLine[] {
  const groups = new Map<string, BomLine>();
  for (const input of inputs) {
    const manufacturer = tidy(input.manufacturer), article = tidy(input.article), model = tidy(input.model);
    const identified = Boolean(manufacturer && article);
    const unit = input.unit ?? 'piece';
    const key = digest(identified
      ? ['bom-v1', input.kind, unit, manufacturer, article, input.variant ?? null]
      : ['bom-v1', input.kind, unit, input.id]);
    const source: BomSource = { id: input.id, designation: input.designation, quantity: input.quantity, quantityBasis: input.basis };
    let line = groups.get(key);
    if (!line) {
      line = { key, kind: input.kind, name: input.name, manufacturer, article, model, execution: input.execution ?? null,
        identified, unit, quantity: null, knownQuantity: null, incompleteSources: 0, sources: [] };
      groups.set(key, line);
    }
    line.sources.push(source);
    if (source.quantity === null) line.incompleteSources++;
  }
  for (const line of groups.values()) {
    line.sources.sort((a, b) => compare(a.designation, b.designation) || compare(a.id, b.id));
    // Keep the known part separately; never present partial or absent quantity as a complete line.
    let sum = 0, error = 0;
    for (const { quantity } of line.sources) {
      if (quantity === null) continue;
      const contribution = quantity - error, next = sum + contribution;
      error = (next - sum) - contribution;
      sum = next;
    }
    if (!Number.isFinite(sum)) throw new ApiError(422, 'BOM_QUANTITY_OUT_OF_RANGE', 'Сумма количеств превышает допустимый диапазон. Уточните исходные длины');
    line.knownQuantity = line.incompleteSources === line.sources.length ? null : sum;
    line.quantity = line.incompleteSources ? null : sum;
  }
  return [...groups.values()].sort((a, b) => bomKinds.indexOf(a.kind) - bomKinds.indexOf(b.kind) ||
    compare(a.name, b.name) || compare(a.article ?? '', b.article ?? '') || compare(a.execution ?? '', b.execution ?? '') ||
    compare(a.sources[0].designation, b.sources[0].designation) || a.key.localeCompare(b.key, 'en'));
}

export class ProjectBom {
  constructor(private readonly database: Sequelize) {}

  private select<T extends object>(sql: string, projectId: number, transaction: Transaction) {
    return this.database.query<T>(sql, { type: QueryTypes.SELECT, replacements: { projectId, limit: maxSources + 1 }, transaction });
  }

  async snapshot(projectId: number, filter: BomFilter, externalTransaction?: Transaction): Promise<BomSnapshot> {
    const read = async (transaction: Transaction) => {
      const query = <T extends object>(sql: string) => this.select<T>(sql, projectId, transaction);
      const [project] = await query<BomProject>('SELECT id,name,code FROM projects WHERE id=:projectId');
      if (!project) throw new ApiError(404, 'PROJECT_NOT_FOUND', 'Проект не найден');
      const items: Source[] = [];
      const add = (...sources: Source[]) => {
        if (items.length + sources.length > maxSources) throw new ApiError(422, 'BOM_TOO_LARGE', 'Спецификация превышает 30 000 исходных позиций');
        items.push(...sources);
      };
      const devices = await query<Device>(`SELECT d.id,d.posDesignation designation,d.deviceType name,d.dataCategory category,d.exVersion ex,
        k.manufacturer,k.article,CASE WHEN d.dataCategory='zra' THEN z.exVersion ELSE k.exVersion END parameterEx,
        k.scale,k.measuringLimits limits,k.power,k.measureUnit measuringUnit,z.designType design,z.valveType valve,z.actuatorType actuator,
        z.nominalDiameter dn,z.pressureRating pn,z.fittingsCount fittings FROM device_references d
        LEFT JOIN kips k ON k.deviceReferenceId=d.id AND d.dataCategory='kip'
        LEFT JOIN zras z ON z.deviceReferenceId=d.id AND d.dataCategory='zra'
        WHERE d.project_id=:projectId ORDER BY d.id LIMIT :limit`);
      for (const row of devices) {
        const variants = [
          ['Взрывозащита устройства', tidy(row.ex)], ['Взрывозащита в параметрах', tidy(row.parameterEx)],
          ['Шкала', tidy(row.scale)], ['Пределы измерения', tidy(row.limits)], ['Единица измерения', tidy(row.measuringUnit)],
          ['Питание', tidy(row.power)], ['Исполнение', tidy(row.design)], ['Арматура', tidy(row.valve)],
          ['Привод', tidy(row.actuator)], ['DN', tidy(row.dn)], ['PN', tidy(row.pn)],
        ] as const;
        add({ kind: 'device', id: String(row.id), designation: row.designation, name: row.name, manufacturer: row.manufacturer,
          article: row.article, model: null, execution: executionLabel(variants), variant: [row.category, row.name, variants], quantity: 1, basis: null });
        if (row.fittings !== null && Number.isSafeInteger(row.fittings) && row.fittings > 0) {
          add({ kind: 'fitting', id: String(row.id), name: 'Фитинги ЗРА', designation: row.designation, manufacturer: null,
            article: null, model: null, quantity: row.fittings, basis: 'Количество фитингов в параметрах ЗРА' });
        }
      }
      for (const [kind, sql] of [
        ['cabinet', 'SELECT id,name designation,\'Шкаф\' name,NULL model FROM io_cabinets WHERE project_id=:projectId'],
        ['controller', 'SELECT p.id,b.name || \' / \' || p.name designation,\'Контроллер\' name,p.model FROM io_controllers p JOIN io_cabinets b ON b.project_id=p.project_id AND b.id=p.cabinet_id WHERE p.project_id=:projectId'],
        ['station', 'SELECT s.id,p.name || \' / \' || s.name designation,\'Станция\' name,s.model FROM io_stations s JOIN io_controllers p ON p.project_id=s.project_id AND p.id=s.controller_id WHERE s.project_id=:projectId'],
        ['strip', 'SELECT id,label designation,\'Клеммник\' name,NULL model FROM wire_strips WHERE project_id=:projectId'],
        ['terminal', 'SELECT p.id,s.label || \' / \' || p.label designation,\'Клемма\' name,NULL model FROM wire_points p JOIN wire_strips s ON s.project_id=p.project_id AND s.id=p.strip_id WHERE p.project_id=:projectId AND p.kind=\'terminal\''],
      ] as const) {
        for (const row of await query<Hardware>(sql + ' ORDER BY 1 LIMIT :limit')) {
          add({ ...row, kind, manufacturer: null, article: null, quantity: 1, basis: null });
        }
      }
      for (const row of await query<{ id: string; designation: string; configuration_json: string }>(`SELECT m.id,s.name || ' / ' || m.name designation,m.configuration_json FROM io_modules m
        JOIN io_stations s ON s.project_id=m.project_id AND s.id=m.station_id WHERE m.project_id=:projectId ORDER BY m.id LIMIT :limit`)) {
        const config = moduleDefinitionSchema.parse(JSON.parse(row.configuration_json));
        const channels = config.channels.map(channel => [channel.label, [...channel.modes].sort((a, b) => compare(a.key, b.key))
          .map(mode => [mode.key, mode.ioType, mode.interfaces.kind, mode.interfaces.kind === 'one_of' ? [...mode.interfaces.values].sort(compare) : null])]);
        const execution = `${config.family}; мест: ${config.occupiedSlots}; каналов: ${config.channels.length}`;
        add({ id: row.id, kind: 'module', designation: row.designation, name: config.name, manufacturer: config.manufacturer, article: config.article,
          model: null, variant: [config.family, config.name, config.occupiedSlots, channels], execution, quantity: 1, basis: 'Конфигурация установленного модуля' });
      }
      const cores = new Map<string, Core[]>();
      for (const core of await query<Core>(`SELECT cable_id,kind,color,section_mm2,COUNT(*) count FROM wire_cores
        WHERE project_id=:projectId GROUP BY cable_id,kind,color,section_mm2 ORDER BY cable_id,kind,color,section_mm2 LIMIT :limit`)) {
        const list = cores.get(core.cable_id);
        if (list) list.push(core); else cores.set(core.cable_id, [core]);
      }
      let coreScope = 0;
      for (const rows of cores.values()) coreScope += rows.length;
      if (coreScope > maxSources) throw new ApiError(422, 'BOM_TOO_LARGE', 'Слишком много сочетаний характеристик жил для построения спецификации');
      for (const row of await query<Cable>('SELECT id,label,manufacturer,article,length_m,length_source FROM wire_cables WHERE project_id=:projectId ORDER BY id LIMIT :limit')) {
        const variants = cores.get(row.id) ?? [];
        add({ id: row.id, kind: 'cable', designation: row.label, name: 'Кабель', manufacturer: row.manufacturer, article: row.article, model: null,
          unit: 'm', variant: variants.map(core => [core.kind, core.section_mm2, core.color, core.count]),
          execution: variants.map(core => `${core.count} × ${coreLabels[core.kind] ?? core.kind}${core.section_mm2 === null ? '' : ' ' + core.section_mm2 + ' мм²'}${core.color ? ' (' + core.color + ')' : ''}`).join('; ') || null,
          quantity: row.length_m, basis: row.length_m !== null ? tidy(row.length_source) : null });
      }
      for (const row of await query<{ id: string; label: string | null; article: string | null; section_mm2: number | null }>(`SELECT id,label,article,section_mm2 FROM wire_connections
        WHERE project_id=:projectId AND kind='jumper' ORDER BY id LIMIT :limit`)) {
        add({ id: row.id, kind: 'jumper', designation: tidy(row.label) ?? 'Без обозначения', name: 'Перемычка', manufacturer: null,
          article: row.article, model: null, execution: row.section_mm2 === null ? null : row.section_mm2 + ' мм²', quantity: 1, basis: null });
      }
      const q = terms(filter.q);
      const matches = (line: BomLine) => (!filter.kind || line.kind === filter.kind) && (!q ||
        [line.name, line.manufacturer, line.article, line.model, line.execution, bomKindLabels[line.kind]].some(value => value && terms(value).includes(q)) ||
        line.sources.some(source => terms(source.designation).includes(q)));
      return { project, items: group(items).filter(matches), assumptions };
    };
    return externalTransaction ? read(externalTransaction) : this.database.transaction(read);
  }

  async list(projectId: number, { limit, offset, ...filter }: BomListInput): Promise<BomPage> {
    const { items, ...snapshot } = await this.snapshot(projectId, filter);
    return { ...snapshot, items: items.slice(offset, offset + limit), total: items.length, limit, offset };
  }
}
