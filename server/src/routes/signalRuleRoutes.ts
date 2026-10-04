import { Router, type Request, type Response, type NextFunction } from 'express';
import { Sequelize } from 'sequelize';
import { z } from 'zod';
import { numericId } from '../contracts/devices';
import { signalRuleApplySchema, signalRulePolicySchema, signalRulePreviewSchema } from '../contracts/signalRules';
import { validated } from '../middleware/apiValidation';
import { SignalRules } from '../services/SignalRules';

export function createSignalRuleRouter(database:Sequelize) {
  const router=Router(),service=new SignalRules(database),params=z.object({projectId:numericId});
  const run=(action:(req:Request,res:Response)=>Promise<void>)=>async(req:Request,res:Response,next:NextFunction)=>{try{await action(req,res);}catch(error){next(error);}};
  router.get('/:projectId/signal-rules',run(async(req,res)=>{res.json(await service.policy(validated(params,req.params).projectId));}));
  router.put('/:projectId/signal-rules',run(async(req,res)=>{res.json(await service.savePolicy(validated(params,req.params).projectId,validated(signalRulePolicySchema,req.body),req.user!.id));}));
  router.post('/:projectId/signal-rules/preview',run(async(req,res)=>{res.json(await service.preview(validated(params,req.params).projectId,validated(signalRulePreviewSchema,req.body)));}));
  router.post('/:projectId/signal-rules/apply',run(async(req,res)=>{res.json(await service.apply(validated(params,req.params).projectId,validated(signalRuleApplySchema,req.body),{actorId:req.user!.id,requestId:req.requestId,source:'signal-rules'}));}));
  return router;
}
