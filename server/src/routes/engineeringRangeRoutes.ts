import { Router } from 'express';
import { QueryTypes, type Sequelize } from 'sequelize';
import { numericId } from '../contracts/devices';
import { engineeringRangeSubjectSchema, previewEngineeringRange } from '../contracts/engineeringQuantities';
import { ApiError } from '../errors/ApiError';
import { validated } from '../middleware/apiValidation';
import { ProjectAccess } from '../services/ProjectAccess';

type RangeSeed = Parameters<typeof previewEngineeringRange>[0];

export function createEngineeringRangeRouter(database: Sequelize) {
  const router = Router(), access = new ProjectAccess(database);
  router.get('/:projectId/engineering/range-preview', async (req, res, next) => {
    try {
      const projectId = validated(numericId, req.params.projectId);
      const subject = validated(engineeringRangeSubjectSchema, req.query);
      const preview = await database.transaction(async transaction => {
        await access.require(projectId, req.user?.id, 'read', transaction);
        const sql = subject.kind === 'kip'
          ? `SELECT k.scale AS rangeText,k.measureUnit AS unitText FROM kips k
              JOIN device_references r ON r.id=k.deviceReferenceId WHERE r.project_id=:projectId AND r.id=:id`
          : `SELECT range_text AS rangeText,measure_unit AS unitText,range_min AS numericMin,range_max AS numericMax
              FROM signal_instances WHERE project_id=:projectId AND id=:id`;
        const [source] = await database.query<RangeSeed>(sql, { type: QueryTypes.SELECT, replacements: { projectId, id: subject.id }, transaction });
        if (!source) throw new ApiError(404, 'RANGE_SUBJECT_NOT_FOUND', 'Данные объекта не найдены в проекте');
        return previewEngineeringRange(source);
      });
      res.set('Cache-Control', 'private, no-store').json(preview);
    } catch (error) { next(error); }
  });
  return router;
}
