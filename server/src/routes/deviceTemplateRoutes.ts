import { Router, type Request, type Response, type NextFunction } from 'express';
import { Sequelize } from 'sequelize';
import { z } from 'zod';
import { numericId } from '../contracts/devices';
import { createTemplateSchema, publishTemplateVersionSchema, templateArchiveSchema, templateCreateApplySchema, templateCreatePreviewSchema, templateUpdateApplySchema, templateUpdatePreviewSchema } from '../contracts/deviceTemplates';
import { validated } from '../middleware/apiValidation';
import { DeviceTemplates } from '../services/DeviceTemplates';

export function createDeviceTemplateRouter(database:Sequelize) {
  const router=Router(),service=new DeviceTemplates(database),params=z.object({projectId:numericId}),templateParams=params.extend({templateId:numericId});
  const paging=z.object({limit:z.coerce.number().int().min(1).max(100).default(25),offset:z.coerce.number().int().min(0).max(10000000).default(0)});
  const run=(action:(req:Request,res:Response)=>Promise<void>)=>async(req:Request,res:Response,next:NextFunction)=>{try{await action(req,res);}catch(error){next(error);}};
  const actor=(req:Request)=>({actorId:req.user!.id,requestId:req.requestId,source:'template'});
  router.get('/:projectId/device-templates',run(async(req,res)=>{const {projectId}=validated(params,req.params),query=validated(paging.extend({q:z.string().trim().max(255).default('')}).strict(),req.query);res.json(await service.list(projectId,query.limit,query.offset,query.q));}));
  router.post('/:projectId/device-templates',run(async(req,res)=>{const {projectId}=validated(params,req.params);res.status(201).json(await service.create(projectId,validated(createTemplateSchema,req.body),req.user!.id));}));
  router.get('/:projectId/device-templates/:templateId',run(async(req,res)=>{const {projectId,templateId}=validated(templateParams,req.params);res.json(await service.detail(projectId,templateId));}));
  router.put('/:projectId/device-templates/:templateId/archive',run(async(req,res)=>{const {projectId,templateId}=validated(templateParams,req.params);res.json(await service.archive(projectId,templateId,validated(templateArchiveSchema,req.body)));}));
  router.get('/:projectId/device-templates/:templateId/versions',run(async(req,res)=>{const {projectId,templateId}=validated(templateParams,req.params),query=validated(paging.strict(),req.query);res.json(await service.versions(projectId,templateId,query.limit,query.offset));}));
  router.get('/:projectId/device-templates/:templateId/instances',run(async(req,res)=>{const {projectId,templateId}=validated(templateParams,req.params),query=validated(paging.extend({q:z.string().trim().max(255).default('')}).strict(),req.query);res.json(await service.instances(projectId,templateId,query.limit,query.offset,query.q));}));
  router.post('/:projectId/device-templates/:templateId/versions',run(async(req,res)=>{const {projectId,templateId}=validated(templateParams,req.params);res.status(201).json(await service.publish(projectId,templateId,validated(publishTemplateVersionSchema,req.body),req.user!.id));}));
  router.get('/:projectId/device-template-versions/:versionId',run(async(req,res)=>{const {projectId,versionId}=validated(params.extend({versionId:numericId}),req.params);res.json(await service.getVersion(projectId,versionId));}));
  router.post('/:projectId/device-templates/create/preview',run(async(req,res)=>{const {projectId}=validated(params,req.params);res.json(await service.previewCreate(projectId,validated(templateCreatePreviewSchema,req.body)));}));
  router.post('/:projectId/device-templates/create/apply',run(async(req,res)=>{const {projectId}=validated(params,req.params);res.status(201).json(await service.applyCreate(projectId,validated(templateCreateApplySchema,req.body),actor(req)));}));
  router.post('/:projectId/device-templates/update/preview',run(async(req,res)=>{const {projectId}=validated(params,req.params);res.json(await service.previewUpdate(projectId,validated(templateUpdatePreviewSchema,req.body)));}));
  router.post('/:projectId/device-templates/update/apply',run(async(req,res)=>{const {projectId}=validated(params,req.params);res.json(await service.applyUpdate(projectId,validated(templateUpdateApplySchema,req.body),actor(req)));}));
  router.get('/:projectId/devices/:deviceId/template',run(async(req,res)=>{const {projectId,deviceId}=validated(params.extend({deviceId:numericId}),req.params);res.json(await service.binding(projectId,deviceId));}));
  return router;
}
