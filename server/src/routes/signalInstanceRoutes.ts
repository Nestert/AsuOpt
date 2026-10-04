import { Request, RequestHandler, Response, Router } from 'express';
import { Sequelize } from 'sequelize';
import { z } from 'zod';
import { numericId } from '../contracts/devices';
import { signalDetailApplySchema, signalDetailPreviewSchema, signalInstanceListSchema, signalInstancePatchSchema, signalInstanceReviewSchema, signalUndetailSchema } from '../contracts/signalInstances';
import { validated } from '../middleware/apiValidation';
import { SignalInstances } from '../services/SignalInstances';
const run=(action:(_req:Request,_res:Response)=>Promise<unknown>):RequestHandler=>(req,res,next)=>{action(req,res).catch(next);};
/** Parent project router authenticates and supplies the verified actor. */
export function createSignalInstanceRouter(database:Sequelize):Router{
  const router=Router(),service=new SignalInstances(database),prefix='/:projectId/signal-instances';
  const ids=(req:Request)=>({projectId:validated(numericId,req.params.projectId),id:validated(z.string().uuid().transform(value=>value.toLowerCase()),req.params.instanceId)});
  router.get(prefix,run(async(req,res)=>res.json(await service.list(validated(numericId,req.params.projectId),validated(signalInstanceListSchema,req.query)))));
  router.get(prefix+'/summary',run(async(req,res)=>res.json(await service.summary(validated(numericId,req.params.projectId)))));
  router.post(prefix+'/detail/preview',run(async(req,res)=>res.json(await service.preview(validated(numericId,req.params.projectId),validated(signalDetailPreviewSchema,req.body)))));
  router.post(prefix+'/detail/apply',run(async(req,res)=>res.json(await service.detail(validated(numericId,req.params.projectId),validated(signalDetailApplySchema,req.body),req.user!.id))));
  router.get(prefix+'/:instanceId',run(async(req,res)=>{const {projectId,id}=ids(req);res.json(await service.get(projectId,id));}));
  router.put(prefix+'/:instanceId',run(async(req,res)=>{const {projectId,id}=ids(req);res.json(await service.update(projectId,id,validated(signalInstancePatchSchema,req.body),req.user!.id));}));
  router.post(prefix+'/:instanceId/review',run(async(req,res)=>{const {projectId,id}=ids(req);res.json(await service.review(projectId,id,validated(signalInstanceReviewSchema,req.body),req.user!.id));}));
  router.post(prefix+'/:instanceId/undetail',run(async(req,res)=>{const {projectId,id}=ids(req);res.json(await service.undetail(projectId,id,validated(signalUndetailSchema,req.body),req.user!.id));}));
  return router;
}
