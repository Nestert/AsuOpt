import { Request, Response } from 'express';
import { Device } from '../models/Device';
import { DeviceReference } from '../models/DeviceReference';
import { Op } from 'sequelize';
import { validLinks } from '../services/signalAssignments';

// Интерфейс для объекта сводки
interface SignalSummary {
  totalAI: number;
  totalAO: number;
  totalDI: number;
  totalDO: number;
  totalSignals: number;
  totalDevices: number;
}

// Получить список уникальных типов устройств из таблицы Device
export const getUniqueDeviceTypes = async (req: Request, res: Response) => {
  try {
    const devices = await Device.findAll({
      attributes: ['deviceType'],
      where: {
        projectId: Number(req.query.projectId),
        deviceType: {
          [Op.not]: null,
          [Op.ne]: ''
        }
      },
      group: ['deviceType'],
      order: [['deviceType', 'ASC']]
    });
    
    const deviceTypes = devices.map(device => device.deviceType);
    res.json(deviceTypes);
  } catch (error) {
    console.error('Ошибка при получении уникальных типов устройств:', error);
    res.status(500).json({ error: 'Не удалось получить уникальные типы устройств' });
  }
};

// Получить список уникальных типов устройств из таблицы DeviceReference
export const getUniqueDeviceTypesFromReference = async (req: Request, res: Response) => {
  try {
    const { projectId } = req.query;
    console.log(`Вызов метода getUniqueDeviceTypesFromReference для проекта ${projectId || 'все'}`);
    
    const whereCondition: any = {
      deviceType: {
        [Op.not]: null,
        [Op.ne]: ''
      }
    };
    
    if (projectId) {
      whereCondition.projectId = parseInt(projectId as string, 10);
    }
    
    const deviceReferences = await DeviceReference.findAll({
      attributes: ['deviceType'],
      where: whereCondition,
      group: ['deviceType'],
      order: [['deviceType', 'ASC']]
    });
    
    const deviceTypes = deviceReferences.map(device => device.deviceType);
    console.log(`Получены типы устройств из DeviceReference для проекта ${projectId || 'все'}:`, deviceTypes);
    
    res.json(deviceTypes);
  } catch (error) {
    console.error('Ошибка при получении уникальных типов устройств из справочника:', error);
    res.status(500).json({ error: 'Не удалось получить уникальные типы устройств из справочника' });
  }
};

// Получить сводную таблицу сигналов
export const getSignalsSummary = async (req: Request, res: Response) => {
  try {
    const { projectId } = req.query;
    console.log(`getSignalsSummary: получаем сводку для проекта ${projectId || 'все'}`);
    
    // 1. Получаем все уникальные типы устройств для проекта (или все, если проект не указан)
    const deviceCountWhere: any = {
      deviceType: {
        [Op.not]: null,
        [Op.ne]: ''
      }
    };
    
    if (projectId) {
      deviceCountWhere.projectId = parseInt(projectId as string, 10);
    }

    const deviceTypeCounts = await DeviceReference.findAll({
      attributes: [
        'deviceType',
        [DeviceReference.sequelize!.fn('COUNT', DeviceReference.sequelize!.col('id')), 'count']
      ],
      where: deviceCountWhere,
      group: ['deviceType'],
      order: [['deviceType', 'ASC']]
    });

    const deviceCounts: {[key: string]: number} = {};
    const validDeviceTypes: string[] = [];
    
    deviceTypeCounts.forEach((result: any) => {
      deviceCounts[result.deviceType] = parseInt(result.getDataValue('count') || '0', 10);
      validDeviceTypes.push(result.deviceType);
    });

    // 2. Получаем количество сигналов по типам
    const signalCountsByType: {[key: string]: {ai: number, ao: number, di: number, do: number}} = {};
    
    validDeviceTypes.forEach(type => {
      signalCountsByType[type] = { ai: 0, ao: 0, di: 0, do: 0 };
    });

    for (const row of await validLinks(Number(projectId))) {
      const counts = signalCountsByType[row.deviceType];
      if (!counts) continue;
      switch (row.type) {
        case 'AI': counts.ai += row.count; break;
        case 'AO': counts.ao += row.count; break;
        case 'DI': counts.di += row.count; break;
        case 'DO': counts.do += row.count; break;
      }
    }

    // 3. Формируем итоговый массив
    const deviceTypeSignals = validDeviceTypes.map(deviceType => {
      const counts = signalCountsByType[deviceType] || { ai: 0, ao: 0, di: 0, do: 0 };
      return {
        deviceType,
        deviceCount: deviceCounts[deviceType] || 0,
        aiCount: counts.ai,
        aoCount: counts.ao,
        diCount: counts.di,
        doCount: counts.do
      };
    });

    // 4. Вычисляем суммарные значения
    const summary: SignalSummary = {
      totalAI: 0, totalAO: 0, totalDI: 0, totalDO: 0, totalSignals: 0, totalDevices: 0
    };

    deviceTypeSignals.forEach(dts => {
      summary.totalAI += dts.aiCount;
      summary.totalAO += dts.aoCount;
      summary.totalDI += dts.diCount;
      summary.totalDO += dts.doCount;
      summary.totalDevices += dts.deviceCount;
    });

    summary.totalSignals = summary.totalAI + summary.totalAO + summary.totalDI + summary.totalDO;

    res.json({
      deviceTypeSignals,
      summary
    });
  } catch (error) {
    console.error('Ошибка при получении сводной таблицы сигналов:', error);
    res.status(500).json({ error: 'Не удалось получить сводную таблицу сигналов' });
  }
};
