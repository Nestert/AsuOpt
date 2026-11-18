import type { RevisionDeviceChange, RevisionFieldChange, RevisionValue } from '../contracts/revisions';
import { ApiError } from '../errors/ApiError';

type RevisionDevice = { id: number; designation: string; fields: Readonly<Record<string, RevisionValue>> };
export type ProjectRevisionSnapshot = { projectId: number; devices: readonly RevisionDevice[] };
type CopyOrigins = { before: ReadonlyMap<number, string>; after: ReadonlyMap<number, string> };

function identity(projectId: number, deviceId: number, origins?: ReadonlyMap<number, string>) {
  const origin = origins?.get(deviceId);
  return origin ? `origin:${origin}` : `project:${projectId}:${deviceId}`;
}

function indexDevices(snapshot: ProjectRevisionSnapshot, origins?: ReadonlyMap<number, string>) {
  const result = new Map<string, RevisionDevice>();
  for (const device of snapshot.devices) {
    const key = identity(snapshot.projectId, device.id, origins);
    if (result.has(key)) throw new ApiError(409, 'REVISION_DUPLICATE_DEVICE_ID', 'В выпуске повторяется идентификатор устройства');
    result.set(key, device);
  }
  return result;
}

function canonical(value: RevisionValue): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const record = value as Readonly<Record<string, RevisionValue>>;
  return `{${Object.keys(record).sort().map(key => `${JSON.stringify(key)}:${canonical(record[key])}`).join(',')}`;
}

type ParentMatcher = (_before: number, _after: number) => boolean;

function compareFields(before: RevisionDevice['fields'], after: RevisionDevice['fields'], parentMatches?: ParentMatcher): RevisionFieldChange[] {
  const changes: RevisionFieldChange[] = [];
  for (const field of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()) {
    const hadField = Object.prototype.hasOwnProperty.call(before, field), hasField = Object.prototype.hasOwnProperty.call(after, field);
    if (hadField && hasField) {
      const left = before[field], right = after[field];
      const equal = field === 'parentDeviceReferenceId' && parentMatches && typeof left === 'number' && typeof right === 'number'
        ? parentMatches(left, right) : canonical(left) === canonical(right);
      if (equal) continue;
    }
    changes.push({ field, ...(hadField ? { before: before[field] } : {}), ...(hasField ? { after: after[field] } : {}) });
  }
  return changes;
}

/** Cross-project correspondence comes only from the copy transaction. */
export function compareProjectRevisionDevices(before: ProjectRevisionSnapshot, after: ProjectRevisionSnapshot, origins?: CopyOrigins): RevisionDeviceChange[] {
  const cross = before.projectId !== after.projectId;
  if (cross && !origins) throw new ApiError(409, 'REVISION_PROJECT_MISMATCH', 'Для сравнения разных проектов нужно подтверждённое соответствие устройств');
  const earlier = indexDevices(before, cross ? origins?.before : undefined), later = indexDevices(after, cross ? origins?.after : undefined);
  const matchesParent = cross ? (left: number, right: number) => {
    const origin = origins?.before.get(left);
    return origin !== undefined && origin === origins?.after.get(right);
  } : undefined;
  const keys = [...new Set([...earlier.keys(), ...later.keys()])];
  const changes: RevisionDeviceChange[] = [];
  for (const key of keys) {
    const left = earlier.get(key), right = later.get(key);
    const deviceId = (left ?? right)!.id;
    const sides = cross ? { ...(left ? { beforeDeviceId: left.id } : {}), ...(right ? { afterDeviceId: right.id } : {}) } : {};
    if (!left || !right) {
      changes.push({ deviceId, ...sides, kind: left ? 'removed' : 'added', beforeDesignation: left?.designation ?? null, afterDesignation: right?.designation ?? null, fields: [] });
      continue;
    }
    const renamed = left.designation !== right.designation, fields = compareFields(left.fields, right.fields, matchesParent);
    if (renamed || fields.length) changes.push({ deviceId, ...sides, kind: renamed ? 'renamed' : 'modified', beforeDesignation: left.designation, afterDesignation: right.designation, fields });
  }
  return changes.sort((a, b) => a.deviceId - b.deviceId || a.kind.localeCompare(b.kind, 'en'));
}
