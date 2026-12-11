import { RequestHandler } from 'express';
import { Project } from '../models/Project';

// Legacy clients may omit projectId only on a single-project installation.
export const signalProject: RequestHandler = async (req, res, next) => {
  try {
    const ids = [req.query.projectId, req.body?.projectId].filter(id => id !== undefined);
    if (ids.some(id => !['string', 'number'].includes(typeof id) ||
      !/^[1-9][0-9]*$/.test(String(id)) || !Number.isSafeInteger(Number(id)) ||
      Number(id) !== Number(ids[0]))) {
      res.status(400).json({ error: 'Некорректный или противоречивый projectId' });
      return;
    }
    const projects = await Project.findAll({
      attributes: ['id'], where: ids.length ? { id: Number(ids[0]) } : {}, limit: 2,
    });
    if (projects.length !== 1) {
      res.status(ids.length ? 404 : 400).json({ error: ids.length ? 'Проект не найден' : 'Укажите projectId' });
      return;
    }
    req.query.projectId = String(projects[0].id);
    next();
  } catch (error) {
    next(error);
  }
};
