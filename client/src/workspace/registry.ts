import type { DeviceReference, Kip, Zra } from '../interfaces/DeviceReference';
import type { DeviceFiltersInterface as Filters } from '../interfaces/DeviceFilters';

export type DeviceRow = DeviceReference & { kip?: Kip | null; zra?: Zra | null };
export const category = (d: DeviceRow) => (d.kip ? 'kip' : d.zra ? 'zra' : 'unknown');
export const categories = { kip: 'КИП', zra: 'ЗРА', unknown: 'Без категории' };
export const facets = {
  dataType: 'Категория',
  deviceType: 'Тип устройства',
  systemCode: 'Код системы',
  plcType: 'ПЛК',
  exVersion: 'Ex-версия',
  section: 'Секция',
  unitArea: 'Участок',
  manufacturer: 'Производитель',
  measureUnit: 'Ед. измерения',
  responsibilityZone: 'Зона ответственности',
  connectionScheme: 'Схема подключения',
  power: 'Питание',
  environmentCharacteristics: 'Окружающая среда',
  signalPurpose: 'Назначение сигнала',
  designType: 'Конструкция',
  valveType: 'Тип клапана',
  actuatorType: 'Привод',
  pipePosition: 'Положение трубы',
  nominalDiameter: 'Диаметр',
  pressureRating: 'Давление',
  pipeMaterial: 'Материал трубы',
  medium: 'Среда',
  positionSensor: 'Датчик положения',
  solenoidType: 'Тип соленоида',
  emergencyPosition: 'Аварийное положение',
};
export const textFields = {
  posDesignation: 'Обозначение',
  description: 'Описание',
  createdAtStart: 'Создано с',
  createdAtEnd: 'Создано по',
  updatedAtStart: 'Изменено с',
  updatedAtEnd: 'Изменено по',
};
export type Facet = keyof typeof facets;
export function values(d: DeviceRow, field: Facet) {
  if (field === 'dataType') return [category(d)];
  if (field === 'systemCode') return [d.systemCode || 'Без системы'];
  if (field === 'deviceType') return [d.deviceType];
  const key = field === 'plcType' ? 'plc' : field;
  return Array.from(
    new Set(
      [d[field as keyof DeviceRow], d.kip?.[key as keyof Kip], d.zra?.[key as keyof Zra]].filter(
        (v): v is string => typeof v === 'string' && v !== '',
      ),
    ),
  );
}
export function readFilters(raw: string | null): Filters {
  const result: Record<string, string | string[]> = {};
  try {
    const input = JSON.parse(raw || '{}');
    for (const key of Object.keys(facets)) {
      const list = input?.[key];
      if (Array.isArray(list) && list.length && list.every((x) => typeof x === 'string')) result[key] = list;
    }
    for (const key of Object.keys(textFields))
      if (typeof input?.[key] === 'string' && input[key]) result[key] = input[key];
  } catch {
    return {};
  }
  return result;
}
export function filterRows(rows: DeviceRow[], search: string, filters: Filters) {
  const q = search.toLocaleLowerCase().trim();
  const entries = Object.entries(filters);
  return rows.filter((d) => {
    if (
      q &&
      ![...Object.values(d), ...Object.values(d.kip || {}), ...Object.values(d.zra || {})].some(
        (v) => typeof v === 'string' && v.toLocaleLowerCase().includes(q),
      )
    )
      return false;
    return entries.every(([key, v]) => {
      if (Array.isArray(v)) return !v.length || values(d, key as Facet).some((x) => v.includes(x));
      if (key === 'posDesignation' || key === 'description')
        return (d[key] || '').toLocaleLowerCase().includes(v.toLocaleLowerCase());
      const stamp = d[key.startsWith('created') ? 'createdAt' : 'updatedAt'];
      return !!stamp && (key.endsWith('Start') ? stamp.slice(0, 10) >= v : stamp.slice(0, 10) <= v);
    });
  });
}
export type Branch = { depth: number; key: string; title: string; children?: Branch[]; isLeaf?: boolean };
export const compare = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' }).compare;
export function buildTree(rows: DeviceRow[], byName: boolean) {
  const nodes: Branch[] = [];
  const groups = new Map<string, number[]>();
  const index = new Map<string, Branch[]>();
  for (const d of rows) {
    const path = byName
      ? d.posDesignation
          .split(/[^a-zA-Zа-яА-ЯёЁ0-9]+/)
          .filter(Boolean)
          .slice(0, -1)
      : [d.systemCode || '', d.deviceType || ''];
    let children = nodes;
    path.forEach((title, i) => {
      const key = JSON.stringify(path.slice(0, i + 1));
      if (!index.has(key)) {
        const branch: Branch[] = [];
        index.set(key, branch);
        groups.set(key, []);
        children.push({
          depth: i,
          key,
          title: title || (i === 0 ? 'Без системы' : 'Без типа'),
          children: branch,
        });
      }
      groups.get(key)!.push(d.id);
      children = index.get(key)!;
    });
    children.push({ depth: path.length, key: 'd' + d.id, title: d.posDesignation, isLeaf: true });
  }
  function sort(list: Branch[]) {
    list.sort((a, b) => Number(!!a.isLeaf) - Number(!!b.isLeaf) || compare(a.title, b.title));
    list.forEach((item) => {
      if (item.children) sort(item.children);
    });
  }
  sort(nodes);
  return { nodes, groups };
}
