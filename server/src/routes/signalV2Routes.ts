import { NextFunction, Request, Response, Router } from 'express';
import { Sequelize } from 'sequelize';
import { sequelize } from '../config/database';
import { numericId, signalDefinitionCreateSchema, signalDefinitionPatchSchema, signalListOptionsSchema } from '../contracts/devices';
import { validated } from '../middleware/apiValidation';
import { authenticateToken, requireAdmin } from '../middleware/auth';
import { CanonicalSignalCatalog } from '../services/CanonicalSignalCatalog';

export function createSignalV2Router(database: Sequelize = sequelize) {
  const router = Router(); const catalog = new CanonicalSignalCatalog(database);
  router.use(authenticateToken);
  router.get('/', async (req: Request, res: Response, next: NextFunction) => {
    try { const options = validated(signalListOptionsSchema, req.query); res.json(await catalog.list({ ...options, accessUserId: req.user!.id, order: options.order ?? 'ASC' })); } catch (error) { next(error); }
  });
  router.post('/', requireAdmin, async (req: Request, res: Response, next: NextFunction) => {
    try { res.status(201).json(await catalog.save(validated(signalDefinitionCreateSchema, req.body), undefined, req.user!.id)); } catch (error) { next(error); }
  });
  router.get('/:signalId',async(req:Request,res:Response,next:NextFunction)=>{
    try{res.json(await catalog.detail(validated(numericId,req.params.signalId), req.user!.id));}catch(error){next(error);}
  });
  router.put('/:signalId', requireAdmin, async (req: Request, res: Response, next: NextFunction) => {
    try { res.json(await catalog.save(validated(signalDefinitionPatchSchema, req.body), validated(numericId, req.params.signalId), req.user!.id)); } catch (error) { next(error); }
  });
  router.delete('/:signalId', requireAdmin, async (req: Request, res: Response, next: NextFunction) => {
    try { await catalog.remove(validated(numericId, req.params.signalId)); res.status(204).end(); } catch (error) { next(error); }
  });
  return router;
}
export default createSignalV2Router();
