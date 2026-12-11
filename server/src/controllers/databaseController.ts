import { Request, Response } from 'express';
import { sequelize } from '../config/database';
import { Device } from '../models/Device';
import { DeviceReference } from '../models/DeviceReference';
import { AssignmentError, assignmentLinks, clearProjectSignals } from '../services/signalAssignments';
import { Kip } from '../models/Kip';
import { Project } from '../models/Project';
import { Signal } from '../models/Signal';
import { User } from '../models/User';
import { Zra } from '../models/Zra';
import { QueryTypes } from 'sequelize';

const tableExists = async (tableName: string): Promise<boolean> => {
  const rows = await sequelize.query<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type='table' AND name = :tableName;",
    {
      type: QueryTypes.SELECT,
      replacements: { tableName },
    }
  );

  return rows.length > 0;
};

const resetSqliteSequence = async (tableName: string): Promise<void> => {
  const sqliteSequenceExists = await tableExists('sqlite_sequence');
  if (!sqliteSequenceExists) {
    return;
  }

  await sequelize.query('DELETE FROM sqlite_sequence WHERE name = :tableName;', {
    replacements: { tableName },
  });
};

const clearCategories = async (): Promise<number> => {
  if (!(await tableExists('signal_categories'))) return 0;
  const deleted = await sequelize.query('DELETE FROM signal_categories', { type: QueryTypes.BULKDELETE });
  await resetSqliteSequence('signal_categories');
  return deleted;
};

/**
 * Контроллер для управления отдельными таблицами базы данных
 */
export class DatabaseController {
  /**
   * Очистка конкретной таблицы
   */
  static async clearTable(req: Request, res: Response): Promise<void> {
    const { tableName } = req.params;
    
    if (!tableName) {
      res.status(400).json({
        success: false,
        message: 'Не указано имя таблицы'
      });
      return;
    }
    
    try {
      console.log(`Запрос на очистку таблицы ${tableName}`);
      
      let countBefore = 0;
      
      const projectId = Number(req.query.projectId);
      switch (tableName) {
        case 'signals':
        case 'device_signals':
          countBefore = await clearProjectSignals(projectId, tableName === 'device_signals');
          break;
        case 'device_type_signals':
          if (await tableExists(tableName)) {
            const changes = await sequelize.query('DELETE FROM device_type_signals WHERE project_id = :projectId', {
              replacements: { projectId }, type: QueryTypes.BULKDELETE,
            });
            countBefore = changes;
          }
          break;
        case 'devices':
        case 'device_references':
          if ((await assignmentLinks(projectId)).length) {
            throw new AssignmentError(409, 'Сначала снимите назначения сигналов');
          }
          countBefore = tableName === 'devices'
            ? await Device.destroy({ where: { projectId } })
            : await DeviceReference.destroy({ where: { projectId } });
          break;
        case 'kips':
          countBefore = await Kip.destroy({ where: { projectId } });
          break;
        case 'zras':
          countBefore = await Zra.destroy({ where: { projectId } });
          break;

        case 'projects':
          if (await Signal.count() || await DeviceReference.count() || await Device.count()) {
            throw new AssignmentError(409, 'Сначала очистите данные проектов');
          }
          countBefore = await Project.count();
          await Project.destroy({ where: {}, force: true });
          await resetSqliteSequence('projects');
          break;

        case 'users':
          countBefore = await User.count();
          await User.destroy({ where: {}, force: true });
          await resetSqliteSequence('users');
          break;

        case 'signal_categories':
          countBefore = await clearCategories();
          break;

        default:
          res.status(400).json({
            success: false,
            message: `Очистка таблицы ${tableName} не поддерживается`,
          });
          return;
      }

      console.log(`Таблица ${tableName} очищена. Удалено ${countBefore} записей.`);
      
      res.status(200).json({
        success: true,
        message: `Таблица ${tableName} успешно очищена`,
        deletedCount: countBefore
      });
    } catch (error) {
      if (error instanceof AssignmentError) {
        res.status(error.status).json({ success: false, message: error.message });
        return;
      }
      console.error(`Ошибка при очистке таблицы ${tableName}:`, error);
      res.status(500).json({
        success: false,
        message: `Ошибка при очистке таблицы ${tableName}`,
        error: error instanceof Error ? error.message : String(error)
      });
    }
  }
  
  /**
   * Получение списка всех таблиц
   */
  static async getAllTables(req: Request, res: Response): Promise<void> {
    try {
      // Получаем список таблиц через SQL запрос
      const tables = await sequelize.query(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%';",
        { type: QueryTypes.SELECT }
      );
      
      res.status(200).json({
        success: true,
        tables: (tables as Array<{ name: string }>).map((table) => table.name)
      });
    } catch (error) {
      console.error('Ошибка при получении списка таблиц:', error);
      res.status(500).json({
        success: false,
        message: 'Ошибка при получении списка таблиц',
        error: error instanceof Error ? error.message : String(error)
      });
    }
  }
} 
