import { Transaction } from 'sequelize';
import { Device } from '../models/Device';
import { DeviceReference } from '../models/DeviceReference';
import { DeviceSignal } from '../models/DeviceSignal';
import { Signal } from '../models/Signal';
import { Kip } from '../models/Kip';
import { Zra } from '../models/Zra';
import { AssignmentError, assignmentLinks } from './signalAssignments';

// Use explicit ID maps for each table, even when source IDs happen to coincide.
export async function copyProjectData(source: number, projectId: number, transaction: Transaction) {
  const links = await assignmentLinks(source, transaction);
  if (links.some(row => row.reason)) throw new AssignmentError(409, 'У проекта есть неразрешённые назначения');
  const options = { where: { projectId: source }, transaction };
  const refs = await DeviceReference.findAll(options);
  const devices = await Device.findAll(options);
  const signals = await Signal.findAll(options);
  const clone = <T extends { id?: number }>(data: T) => ({
    ...data, id: undefined, projectId, createdAt: undefined, updatedAt: undefined,
  });
  const copiedRefs = await DeviceReference.bulkCreate(refs.map(row => clone(row.toJSON())), { transaction });
  const refIds = new Map(refs.map((row, i) => [row.id, copiedRefs[i].id]));
  function remap(ids: Map<number, number>, id: number) {
    const value = ids.get(id);
    if (!value) throw new AssignmentError(409, 'Связь с записью вне проекта');
    return value;
  }
  const kips = await Kip.findAll(options);
  const zras = await Zra.findAll(options);
  await Kip.bulkCreate(kips.map(row => ({
    ...clone(row.toJSON()), deviceReferenceId: remap(refIds, row.deviceReferenceId),
  })), { transaction });
  await Zra.bulkCreate(zras.map(row => ({
    ...clone(row.toJSON()), deviceReferenceId: remap(refIds, row.deviceReferenceId),
  })), { transaction });

  const copiedDevices = await Device.bulkCreate(devices.map(row => ({
    ...clone(row.toJSON()), parentId: null,
  })), { transaction });
  const deviceIds = new Map(devices.map((row, i) => [row.id, copiedDevices[i].id]));
  for (const row of devices) {
    if (row.parentId !== null) {
      await Device.update({ parentId: remap(deviceIds, row.parentId) }, {
        where: { id: remap(deviceIds, row.id), projectId }, transaction,
      });
    }
  }
  const totals = new Map<number, number>();
  for (const row of links) totals.set(row.signalId, (totals.get(row.signalId) || 0) + row.count);
  const copiedSignals = await Signal.bulkCreate(signals.map(row => ({
    ...clone(row.toJSON()), totalCount: totals.get(row.id) || 0,
  })), { transaction });
  const signalIds = new Map(signals.map((row, i) => [row.id, copiedSignals[i].id]));
  await DeviceSignal.bulkCreate(links.map(row => ({
    projectId, deviceId: remap(deviceIds, row.deviceId), signalId: remap(signalIds, row.signalId), count: row.count,
  })), { transaction });
}
