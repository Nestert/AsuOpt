import type { Request, RequestHandler } from 'express';
import type { Sequelize } from 'sequelize';
import { numericId } from '../contracts/devices';
import { ProjectAccess, type ProjectPermission } from '../services/ProjectAccess';
import { validated } from './apiValidation';

export const isReadMethod = (method: string) => method === 'GET' || method === 'HEAD';

// Express has already consumed the project ID in the middleware mount.
export function v2ProjectPermission(req: Request): ProjectPermission {
  if (isReadMethod(req.method)) return 'read';
  // Saved views authorize personal and shared mutations separately in their transaction.
  if (/^\/device-views(?:\/[^/]+)?\/?$/i.test(req.path)) return 'read';
  if (/^\/?$|^\/members(?:\/|$)/i.test(req.path)) return 'owner';
  if (req.method === 'POST' && /^\/(?:exports(?:\/preview)?|(?:io|wiring)\/export(?:\/preview)?|bom\/(?:materials\/lookup|estimate(?:\/(?:export|compare))?)|revisions\/[^/]+\/package(?:\/preview)?|job-notifications\/[^/]+\/read)\/?$/i.test(req.path)) {
    return 'read';
  }
  return 'edit';
}

export function guardProject(database: Sequelize, resolveProject: (_req: Request) => number, resolvePermission: (_req: Request) => ProjectPermission): RequestHandler {
  const access = new ProjectAccess(database);
  return async (req, _res, next) => {
    try {
      await access.require(resolveProject(req), req.user?.id, resolvePermission(req));
      next();
    } catch (error) { next(error); }
  };
}

export const v2ProjectAccess = (database: Sequelize) =>
  guardProject(database, req => validated(numericId, req.params.projectId), v2ProjectPermission);
