import { ApiError } from '../errors/ApiError';

type JsonValue = string | number | boolean | null | readonly JsonValue[] | { readonly [key: string]: JsonValue };
type RevisionDevice = { id: number; designation: string; fields: Readonly<Record<string, JsonValue>> };
export type ProjectRevisionSnapshot = { projectId: number; devices: readonly RevisionDevice[] };
type FieldChange = { field: string; before?: JsonValue; after?: JsonValue };
type DeviceChange = {
  deviceId: number;
  kind: 'added' | 'removed' | 'renamed' | 'modified';
  beforeDesignation: string | null;
  afterDesignation: string | null;
  fields: FieldChange[];
};

function indexDevices(devices: readonly RevisionDevice[]) {
  const result = new Map<number, RevisionDevice>();
  for (const device of devices) {
    if (result.has(device.id)) throw new ApiError(409, 'REVISION_DUPLICATE_DEVICE_ID', 'В выпуске повторяется идентификатор устройства');
    result.set(device.id, device);
  }
  return result;
}

function canonical(value: JsonValue): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const record = value as Readonly<Record<string, JsonValue>>;
  return `{${Object.keys(record).sort().map(key => `${JSON.stringify(key)}:${canonical(record[key])}`).join(',')}}`;
}

function compareFields(before: RevisionDevice['fields'], after: RevisionDevice['fields']): FieldChange[] {
  const changes: FieldChange[] = [];
  for (const field of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()) {
    const hadField = Object.prototype.hasOwnProperty.call(before, field), hasField = Object.prototype.hasOwnProperty.call(after, field);
    if (hadField && hasField && canonical(before[field]) === canonical(after[field])) continue;
    changes.push({ field, ...(hadField ? { before: before[field] } : {}), ...(hasField ? { after: after[field] } : {}) });
  }
  return changes;
}

/** IDs are stable only inside one project. A copy needs an explicit identity map. */
export function compareProjectRevisionDevices(before: ProjectRevisionSnapshot, after: ProjectRevisionSnapshot): DeviceChange[] {
  if (before.projectId !== after.projectId) throw new ApiError(409, 'REVISION_PROJECT_MISMATCH', 'Для сравнения разных проектов нужно подтверждённое соответствие устройств');
  const earlier = indexDevices(before.devices), later = indexDevices(after.devices);
  const changes: DeviceChange[] = [];
  for (const deviceId of [...new Set([...earlier.keys(), ...later.keys()])].sort((a, b) => a - b)) {
    const left = earlier.get(deviceId), right = later.get(deviceId);
    if (!left || !right) {
      changes.push({ deviceId, kind: left ? 'removed' : 'added', beforeDesignation: left?.designation ?? null, afterDesignation: right?.designation ?? null, fields: [] });
      continue;
    }
    const renamed = left.designation !== right.designation, fields = compareFields(left.fields, right.fields);
    if (renamed || fields.length) changes.push({ deviceId, kind: renamed ? 'renamed' : 'modified', beforeDesignation: left.designation, afterDesignation: right.designation, fields });
  }
  return changes;
}
