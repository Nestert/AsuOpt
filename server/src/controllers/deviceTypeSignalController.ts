import type { Request, RequestHandler } from 'express';
import { QueryTypes, type Sequelize } from 'sequelize';
import { numericId } from '../contracts/devices';
import { ApiError } from '../errors/ApiError';
import { validated } from '../middleware/apiValidation';
import { ProjectAccess } from '../services/ProjectAccess';

type TypeSummary = {
  deviceType: string;
  deviceCount: number;
  aiCount: number;
  aoCount: number;
  diCount: number;
  doCount: number;
};

const requestProject = (req: Request) => {
  if (req.query.projectId === undefined) throw new ApiError(400, 'PROJECT_REQUIRED', 'Укажите projectId');
  return validated(numericId, req.query.projectId);
};

export function projectDeviceTypes(database: Sequelize, returnSummary = false): RequestHandler {
  const access = new ProjectAccess(database);
  return async (req, res, next) => {
    try {
      const projectId = requestProject(req);
      const data = await database.transaction(async transaction => {
        await access.require(projectId, req.user?.id, 'read', transaction);
        const options = { replacements: { projectId }, type: QueryTypes.SELECT, transaction } as const;
        if (!returnSummary) {
          const rows = await database.query<{ deviceType: string }>(`SELECT DISTINCT deviceType FROM device_references
            WHERE project_id=:projectId AND deviceType<>'' ORDER BY deviceType`, options);
          return rows.map(row => row.deviceType);
        }
        const deviceTypeSignals = await database.query<TypeSummary>(`SELECT r.deviceType, COUNT(DISTINCT r.id) AS deviceCount,
          SUM(CASE WHEN s.type='AI' THEN a.count ELSE 0 END) AS aiCount,
          SUM(CASE WHEN s.type='AO' THEN a.count ELSE 0 END) AS aoCount,
          SUM(CASE WHEN s.type='DI' THEN a.count ELSE 0 END) AS diCount,
          SUM(CASE WHEN s.type='DO' THEN a.count ELSE 0 END) AS doCount
          FROM device_references r LEFT JOIN device_signals a ON r.id=a.deviceReferenceId AND r.project_id=a.project_id
          LEFT JOIN signals s ON s.id=a.signalId WHERE r.project_id=:projectId AND r.deviceType<>''
          GROUP BY r.deviceType ORDER BY r.deviceType`, options);
        const summary = { totalAI: 0, totalAO: 0, totalDI: 0, totalDO: 0, totalSignals: 0, totalDevices: 0 };
        for (const row of deviceTypeSignals) {
          summary.totalAI += row.aiCount;
          summary.totalAO += row.aoCount;
          summary.totalDI += row.diCount;
          summary.totalDO += row.doCount;
          summary.totalDevices += row.deviceCount;
        }
        summary.totalSignals = summary.totalAI + summary.totalAO + summary.totalDI + summary.totalDO;
        return { deviceTypeSignals, summary };
      });
      res.json(data);
    } catch (error) { next(error); }
  };
}
