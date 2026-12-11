import { QueryTypes, Transaction } from 'sequelize';
import { sequelize } from '../config/database';
import { sqliteWriteTransaction } from '../config/documentReviewTransaction';
import { Kip } from '../models/Kip';
import { Zra } from '../models/Zra';
import { Device } from '../models/Device';
import { DeviceReference } from '../models/DeviceReference';
import { DeviceSignal } from '../models/DeviceSignal';
import { Signal } from '../models/Signal';

export class AssignmentError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

interface Link {
  id: number;
  deviceId: number;
  referenceId: number;
  signalId: number;
  deviceType: string;
  type: string;
  count: number;
  reason: string | null;
}

// Never equate devices.id with device_references.id. Group before joining so
// duplicate designations cannot multiply the totals or choose an arbitrary row.
export async function assignmentLinks(projectId: number, transaction?: Transaction) {
  return sequelize.query<Link>(`
    WITH refs AS (
      SELECT posDesignation, MIN(id) AS id, deviceType, COUNT(*) AS matches
      FROM device_references WHERE project_id=:projectId GROUP BY posDesignation
    ), names AS (
      SELECT deviceDesignation, COUNT(*) AS matches FROM devices
      WHERE project_id=:projectId GROUP BY deviceDesignation
    )
    SELECT a.id, a.deviceId, a.signalId, a.count, r.id AS referenceId, r.deviceType, s.type,
      CASE
        WHEN d.id IS NULL THEN 'missing_device'
        WHEN s.id IS NULL THEN 'missing_signal'
        WHEN d.project_id IS NOT :projectId OR s.project_id IS NOT :projectId OR a.project_id IS NOT :projectId
          THEN 'project_mismatch'
        WHEN n.matches > 1 THEN 'ambiguous_device'
        WHEN r.matches IS NULL OR TRIM(d.deviceDesignation)='' THEN 'missing_reference'
        WHEN r.matches > 1 THEN 'ambiguous_reference'
        WHEN COUNT(*) OVER (PARTITION BY a.deviceId, a.signalId) > 1 THEN 'duplicate_assignment'
      END AS reason
    FROM device_signals a
    LEFT JOIN devices d ON d.id=a.deviceId
    LEFT JOIN signals s ON s.id=a.signalId
    LEFT JOIN names n ON n.deviceDesignation=d.deviceDesignation
    LEFT JOIN refs r ON r.posDesignation=d.deviceDesignation
    WHERE a.project_id=:projectId OR d.project_id=:projectId OR s.project_id=:projectId
    ORDER BY a.id`, { type: QueryTypes.SELECT, replacements: { projectId }, transaction });
}

export async function validLinks(projectId: number, transaction?: Transaction) {
  return (await assignmentLinks(projectId, transaction)).filter(row => !row.reason);
}

export async function resolveDevice(projectId: number, referenceId: number, create: boolean, transaction?: Transaction) {
  const ref = await DeviceReference.findOne({ where: { projectId, id: referenceId }, transaction });
  if (!ref) throw new AssignmentError(404, 'Устройство не найдено');
  const designation = ref.posDesignation;
  const devices = await Device.findAll({ where: { projectId, deviceDesignation: designation }, limit: 2, transaction });
  if (!designation.trim() || devices.length > 1 ||
    await DeviceReference.count({ where: { projectId, posDesignation: designation }, transaction }) !== 1) {
    throw new AssignmentError(409, 'Неоднозначное обозначение устройства');
  }
  if (devices.length || !create) return devices[0];
  return Device.create({
    projectId, systemCode: ref.systemCode || ref.deviceType || 'Unknown',
    equipmentCode: 'Auto', lineNumber: 'Auto', cabinetName: 'Auto',
    deviceDesignation: designation, deviceType: ref.deviceType, description: ref.description || '',
  }, { transaction });
}

export async function refreshTotals(projectId: number, signalIds: number[], transaction: Transaction) {
  const totals = new Map<number, number>();
  for (const row of await validLinks(projectId, transaction)) {
    totals.set(row.signalId, (totals.get(row.signalId) || 0) + row.count);
  }
  for (const id of signalIds) {
    await Signal.update({ totalCount: totals.get(id) || 0 }, { where: { projectId, id }, transaction });
  }
}

export async function changeAssignment(projectId: number, referenceId: number, signalId: number, count?: number) {
  return sqliteWriteTransaction(async transaction => {
    const signal = await Signal.findOne({ where: { id: signalId, projectId }, transaction });
    if (!signal) throw new AssignmentError(404, 'Сигнал не найден');
    const device = await resolveDevice(projectId, referenceId, count !== undefined, transaction);
    if (!device) throw new AssignmentError(404, 'Назначение не найдено');
    const where = { deviceId: device.id, signalId };
    const rows = await DeviceSignal.findAll({ where, limit: 2, transaction });
    if (rows.length > 1 || (rows.length && rows[0].projectId !== projectId)) {
      throw new AssignmentError(409, 'Конфликт существующих назначений');
    }
    let row = rows[0];
    if (count === undefined) {
      if (!row) throw new AssignmentError(404, 'Назначение не найдено');
      await row.destroy({ transaction });
    } else if (row) {
      await row.update({ count }, { transaction });
    } else {
      row = await DeviceSignal.create({ ...where, projectId, count }, { transaction });
    }
    await refreshTotals(projectId, [signalId], transaction);
    return { ...row.toJSON(), deviceId: referenceId };
  });
}

export async function assignMissing(projectId: number, refs: DeviceReference[], signals: Signal[]) {
  return sqliteWriteTransaction(async transaction => {
    const signalIds = signals.map(s => s.id);
    if (await Signal.count({ where: { projectId, id: signalIds }, transaction }) !== signalIds.length) {
      throw new AssignmentError(409, 'Список сигналов проекта изменился');
    }
    let added = 0;
    for (const ref of refs) {
      const device = await resolveDevice(projectId, ref.id, true, transaction);
      const rows = await DeviceSignal.findAll({ where: { deviceId: device.id, signalId: signalIds }, transaction });
      const present = new Set(rows.map(row => row.signalId));
      if (rows.some(row => row.projectId !== projectId) || present.size !== rows.length) {
        throw new AssignmentError(409, 'Конфликт существующих назначений');
      }
      const pending = signalIds.filter(id => !present.has(id)).map(signalId => ({
        projectId, deviceId: device.id, signalId, count: 1,
      }));
      if (pending.length) await DeviceSignal.bulkCreate(pending, { transaction });
      added += pending.length;
    }
    await refreshTotals(projectId, signalIds, transaction);
    return added;
  });
}

export async function clearProjectSignals(projectId: number, assignmentsOnly = false, signalId?: number) {
  return sqliteWriteTransaction(async transaction => {
    const where = signalId === undefined ? { projectId } : { projectId, id: signalId };
    if (signalId !== undefined && !await Signal.findOne({ where, transaction })) {
      throw new AssignmentError(404, 'Сигнал не найден');
    }
    const links = await assignmentLinks(projectId, transaction);
    if (links.some(row => row.reason && (signalId === undefined || row.signalId === signalId))) {
      throw new AssignmentError(409, 'Проверьте неразрешённые назначения');
    }
    const deleted = await DeviceSignal.destroy({
      where: signalId === undefined ? { projectId } : { projectId, signalId }, transaction,
    });
    if (!assignmentsOnly) return Signal.destroy({ where, transaction });
    await Signal.update({ totalCount: 0 }, { where, transaction });
    return deleted;
  });
}

export async function signalExportData(projectId: number, includePlc: boolean) {
  const links = await validLinks(projectId);
  const deviceSignals = await DeviceSignal.findAll({
    where: { projectId, id: links.map(row => row.id) },
    include: [
      { model: Signal, as: 'signal', where: { projectId }, required: true },
      { model: Device, as: 'device', where: { projectId }, required: true },
    ],
    order: [['id', 'ASC']],
  });
  const devicePlcMap = new Map<number, string>();
  if (includePlc) {
    const refs = await DeviceReference.findAll({
      where: { projectId },
      include: [
        { model: Kip, as: 'kip', attributes: ['plc'], where: { projectId }, required: false },
        { model: Zra, as: 'zra', attributes: ['plc'], where: { projectId }, required: false },
      ],
    });
    const plcByRef = new Map(refs.map(ref => [ref.id,
      (ref.get('kip') as Kip)?.plc || (ref.get('zra') as Zra)?.plc || ref.plcType]));
    for (const row of links) devicePlcMap.set(row.deviceId, plcByRef.get(row.referenceId));
  }
  return { deviceSignals, devicePlcMap };
}
