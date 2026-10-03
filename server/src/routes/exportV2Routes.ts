import { Router } from 'express';
import { Sequelize } from 'sequelize';
import { z } from 'zod';
import { numericId } from '../contracts/devices';
import { projectExportSchema } from '../contracts/exports';
import { validated } from '../middleware/apiValidation';
import { projectExports } from '../services/ProjectExports';
export function createExportV2Router(database:Sequelize){
  const router=Router(),service=projectExports(database);
  router.post('/:projectId/exports/preview',async(req,res,next)=>{try{const {projectId}=validated(z.object({projectId:numericId}),req.params);res.json(await service.preview(projectId,validated(projectExportSchema,req.body)));}catch(error){next(error);}});
  router.post('/:projectId/exports',async(req,res,next)=>{try{const {projectId}=validated(z.object({projectId:numericId}),req.params);const file=await service.generate(projectId,validated(projectExportSchema,req.body));res.setHeader('Cache-Control','private, no-store');res.attachment(file.filename).type(file.mimeType).send(file.buffer);}catch(error){next(error);}});
  return router;
}
