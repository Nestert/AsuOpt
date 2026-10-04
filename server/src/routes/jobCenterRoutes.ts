import { Router, type Request, type RequestHandler, type Response } from 'express';
import { Sequelize } from 'sequelize';
import { z } from 'zod';
import { numericId } from '../contracts/devices';
import { jobControlSchema, jobListSchema, jobNotificationListSchema } from '../contracts/jobs';
import { validated } from '../middleware/apiValidation';
import { JobCenter } from '../services/JobCenter';
const run=(action:(_request:Request,_response:Response)=>Promise<void>):RequestHandler=>(req,res,next)=>{action(req,res).catch(next);};
export function createJobCenterRouter(database:Sequelize){
  const router=Router(),service=new JobCenter(database),ids=(req:Request)=>validated(z.object({projectId:numericId,jobId:z.string().uuid().optional(),notificationId:numericId.optional()}),req.params);
  router.get('/:projectId/jobs',run(async(req,res)=>{const {projectId}=ids(req);res.json(await service.list(projectId,validated(jobListSchema,req.query)));}));
  router.get('/:projectId/jobs/:jobId',run(async(req,res)=>{const {projectId,jobId}=ids(req);res.json(await service.get(projectId,jobId!));}));
  for(const action of ['cancel','retry']as const)router.post(`/:projectId/jobs/:jobId/${action}`,run(async(req,res)=>{const {projectId,jobId}=ids(req);res.status(202).json(await service.control(projectId,jobId!,action,validated(jobControlSchema,req.body),req.user!));}));
  router.get('/:projectId/job-notifications',run(async(req,res)=>{const {projectId}=ids(req);res.json(await service.notifications(projectId,req.user!.id,validated(jobNotificationListSchema,req.query)));}));
  router.post('/:projectId/job-notifications/:notificationId/read',run(async(req,res)=>{const {projectId,notificationId}=ids(req);validated(z.object({}).strict(),req.body);res.json(await service.markRead(projectId,notificationId!,req.user!.id));}));
  return router;
}
