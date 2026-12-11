import { Request, Response } from 'express';
import { Signal } from '../models/Signal';
import { DeviceSignal } from '../models/DeviceSignal';
import { Op } from 'sequelize';
import {
  AssignmentError, assignmentLinks, changeAssignment, clearProjectSignals, resolveDevice, validLinks,
} from '../services/signalAssignments';

type SignalListQuery = {
  projectId?: number;
  filterByProject?: boolean;
  limit?: number;
  offset?: number;
  sort?: 'type' | 'name' | 'createdAt' | 'updatedAt' | 'totalCount';
  order?: 'ASC' | 'DESC';
  q?: string;
  type?: 'AI' | 'AO' | 'DI' | 'DO';
};

/**
 * @swagger
 * tags:
 *   - name: Signals
 *     description: Управление сигналами
 * /api/signals:
 *   get:
 *     summary: Получить список сигналов
 *     tags: [Signals]
 *     responses:
 *       200:
 *         description: Список сигналов
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/Signal'
 *   post:
 *     summary: Создать новый сигнал
 *     tags: [Signals]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/Signal'
 *     responses:
 *       201:
 *         description: Сигнал создан
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Signal'
 *       400:
 *         description: Ошибка валидации
 * /api/signals/{id}:
 *   put:
 *     summary: Обновить сигнал
 *     tags: [Signals]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *         description: ID сигнала
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/Signal'
 *     responses:
 *       200:
 *         description: Сигнал обновлен
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Signal'
 *       404:
 *         description: Сигнал не найден
 *   delete:
 *     summary: Удалить сигнал
 *     tags: [Signals]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *         description: ID сигнала
 *     responses:
 *       200:
 *         description: Сигнал удален
 *       404:
 *         description: Сигнал не найден
 */

// Получение всех сигналов
export const getAllSignals = async (req: Request, res: Response) => {
  try {
    const {
      projectId,
      filterByProject,
      limit,
      offset,
      sort,
      order,
      q,
      type,
    } = req.query as unknown as SignalListQuery;

    const hasPagination = typeof limit === 'number' || typeof offset === 'number';
    const sortField = sort ?? 'type';
    const sortOrder = order ?? 'ASC';
    const pagination: { limit?: number; offset?: number } = hasPagination
      ? { limit: limit ?? 100, offset: offset ?? 0 }
      : {};

    const buildSignalWhere = (signalIds?: number[]) => {
      const where: Record<PropertyKey, unknown> = { projectId };

      if (type) {
        where.type = type;
      }

      if (q) {
        where[Op.or] = [
          { name: { [Op.like]: `%${q}%` } },
          { description: { [Op.like]: `%${q}%` } },
          { category: { [Op.like]: `%${q}%` } },
          { connectionType: { [Op.like]: `%${q}%` } },
          { voltage: { [Op.like]: `%${q}%` } },
        ];
      }

      if (signalIds) {
        where.id = { [Op.in]: signalIds };
      }

      return where;
    };

    const signalOrder: Array<[string, 'ASC' | 'DESC']> =
      sortField === 'type'
        ? [['type', sortOrder], ['name', 'ASC']]
        : [[sortField, sortOrder], ['name', 'ASC']];

    const assignedIds = filterByProject
      ? [...new Set((await validLinks(projectId)).map(row => row.signalId))]
      : undefined;
    const where = buildSignalWhere(assignedIds);
    const signals = await Signal.findAll({ where, order: signalOrder, ...pagination });
    if (!hasPagination) return res.status(200).json(signals);
    const total = await Signal.count({ where });
    return res.status(200).json({ items: signals, total, ...pagination });
  } catch (error) {
    console.error('Ошибка при получении сигналов:', error);
    return res.status(500).json({ error: 'Ошибка при получении сигналов' });
  }
};

// Получение сигналов по типу
export const getSignalsByType = async (req: Request, res: Response) => {
  try {
    const { type } = req.params;
    const signals = await Signal.findAll({
      where: { type, projectId: Number(req.query.projectId) },
      order: [['name', 'ASC']]
    });
    return res.status(200).json(signals);
  } catch (error) {
    console.error('Ошибка при получении сигналов по типу:', error);
    return res.status(500).json({ error: 'Ошибка при получении сигналов по типу' });
  }
};

// Создание нового сигнала
export const createSignal = async (req: Request, res: Response) => {
  try {
    const projectId = Number(req.query.projectId);
    const { name, type, description, totalCount, category, connectionType, voltage } = req.body;
    
    // Преобразуем тип сигнала к допустимому формату (AI, AO, DI, DO)
    let signalType = type.trim().toUpperCase();
    
    // Преобразование нестандартных типов в стандартные
    if (signalType === 'SNMP' || signalType === 'MODBUS' || signalType === 'TCP') {
      // Предполагаем, что это цифровой вход
      signalType = 'DI';
    } else if (!['AI', 'AO', 'DI', 'DO'].includes(signalType)) {
      // Если тип не соответствует стандартным, определяем по контексту
      if (signalType.includes('ANALOG') || signalType.includes('АНАЛОГ')) {
        signalType = signalType.includes('INPUT') || signalType.includes('ВХОД') ? 'AI' : 'AO';
      } else if (signalType.includes('DIGITAL') || signalType.includes('ЦИФР')) {
        signalType = signalType.includes('INPUT') || signalType.includes('ВХОД') ? 'DI' : 'DO';
      } else {
        // По умолчанию - цифровой вход
        signalType = 'DI';
      }
    }
    
    // Проверка, что тип сигнала допустим
    if (!['AI', 'AO', 'DI', 'DO'].includes(signalType)) {
      return res.status(400).json({ error: 'Недопустимый тип сигнала. Разрешены только AI, AO, DI, DO' });
    }
    
    // Проверка, что сигнал с таким именем и типом не существует
    const existingSignal = await Signal.findOne({
      where: {
        projectId,
        name,
        type: signalType
      }
    });
    
    if (existingSignal) {
      return res.status(400).json({ error: 'Сигнал с таким именем и типом уже существует' });
    }
    
    const signal = await Signal.create({
      projectId,
      name,
      type: signalType,
      description: description || '',
      totalCount: totalCount || 0,
      category,
      connectionType,
      voltage
    });
    
    return res.status(201).json(signal);
  } catch (error) {
    console.error('Ошибка при создании сигнала:', error);
    return res.status(500).json({ error: 'Ошибка при создании сигнала' });
  }
};

// Обновление сигнала
export const updateSignal = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const projectId = Number(req.query.projectId);
    const { name, type, description, totalCount, category, connectionType, voltage } = req.body;
    
    // Проверка, что тип сигнала допустим
    if (type && !['AI', 'AO', 'DI', 'DO'].includes(type)) {
      return res.status(400).json({ error: 'Недопустимый тип сигнала. Разрешены только AI, AO, DI, DO' });
    }
    
    const signal = await Signal.findOne({ where: { id, projectId } });
    
    if (!signal) {
      return res.status(404).json({ error: 'Сигнал не найден' });
    }
    
    // Проверка, не существует ли другой сигнал с таким же именем и типом
    if (name || type) {
      const existingSignal = await Signal.findOne({
        where: {
          projectId,
          name: name || signal.name,
          type: type || signal.type,
          id: { [Op.ne]: id }
        }
      });
      
      if (existingSignal) {
        return res.status(400).json({ error: 'Сигнал с таким именем и типом уже существует' });
      }
    }
    
    await signal.update({
      name: name || signal.name,
      type: type || signal.type,
      description: description !== undefined ? description : signal.description,
      totalCount: totalCount !== undefined ? totalCount : signal.totalCount,
      category: category !== undefined ? category : signal.category,
      connectionType: connectionType !== undefined ? connectionType : signal.connectionType,
      voltage: voltage !== undefined ? voltage : signal.voltage
    });
    
    return res.status(200).json(signal);
  } catch (error) {
    console.error('Ошибка при обновлении сигнала:', error);
    return res.status(500).json({ error: 'Ошибка при обновлении сигнала' });
  }
};

function assignmentFailure(res: Response, error: unknown) {
  if (error instanceof AssignmentError) return res.status(error.status).json({ error: error.message });
  console.error('Ошибка обработки сигналов:', error);
  return res.status(500).json({ error: 'Ошибка обработки сигналов' });
}

export const deleteSignal = async (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'Некорректный ID' });
    await clearProjectSignals(Number(req.query.projectId), false, id);
    return res.json({ message: 'Сигнал успешно удален' });
  } catch (error) {
    return assignmentFailure(res, error);
  }
};

export const assignSignalToDevice = async (req: Request, res: Response) => {
  try {
    const { deviceId, signalId, count } = req.body;
    if (![deviceId, signalId, count].every(value => Number.isSafeInteger(value) && value > 0)) {
      return res.status(400).json({ error: 'Неверные параметры назначения' });
    }
    return res.json(await changeAssignment(Number(req.query.projectId), deviceId, signalId, count));
  } catch (error) {
    return assignmentFailure(res, error);
  }
};

export const removeSignalFromDevice = async (req: Request, res: Response) => {
  try {
    await changeAssignment(Number(req.query.projectId), Number(req.params.deviceId), Number(req.params.signalId));
    return res.json({ message: 'Назначение успешно удалено' });
  } catch (error) {
    return assignmentFailure(res, error);
  }
};

export const getSignalsSummary = async (req: Request, res: Response) => {
  try {
    const totals = new Map<string, number>();
    for (const row of await validLinks(Number(req.query.projectId))) {
      totals.set(row.type, (totals.get(row.type) || 0) + row.count);
    }
    return res.json([...totals].sort().map(([type, totalCount]) => ({ type, totalCount })));
  } catch (error) {
    return assignmentFailure(res, error);
  }
};

export const getDeviceSignals = async (req: Request, res: Response) => {
  try {
    const projectId = Number(req.query.projectId);
    const referenceId = Number(req.params.deviceId);
    const device = await resolveDevice(projectId, referenceId, false);
    if (!device) return res.json([]);
    const links = await DeviceSignal.findAll({
      where: { projectId, deviceId: device.id },
      include: [{ model: Signal, as: 'signal', required: true, where: { projectId } }],
    });
    if (new Set(links.map(link => link.signalId)).size !== links.length) {
      throw new AssignmentError(409, 'Дублирующиеся назначения');
    }
    return res.json(links.map(row => ({ ...row.toJSON(), deviceId: referenceId })));
  } catch (error) {
    return assignmentFailure(res, error);
  }
};

export const getDiagnostics = async (req: Request, res: Response) => {
  try {
    const links = await assignmentLinks(Number(req.query.projectId));
    return res.json(links.filter(row => row.reason).map(({ id, deviceId, signalId, reason }) =>
      ({ id, deviceId, signalId, reason })));
  } catch (error) {
    return assignmentFailure(res, error);
  }
};

export const clearAllSignals = async (req: Request, res: Response) => {
  try {
    const deletedCount = await clearProjectSignals(Number(req.query.projectId));
    return res.json({ success: true, message: 'Все сигналы проекта успешно удалены', deletedCount });
  } catch (error) {
    return assignmentFailure(res, error);
  }
};
