import { Request, RequestHandler, Response, Router } from 'express';
import multer from 'multer';
import { Sequelize } from 'sequelize';
import { z } from 'zod';
import { numericId } from '../contracts/devices';
import { importApplySchema, importPageSchema, importParseSchema, importPreviewSchema } from '../contracts/imports';
import { importHistoryQuerySchema, importProfileSaveSchema, importSourceRetireSchema } from '../contracts/importHistory';
import { ImportHistory, importRetention } from '../services/ImportHistory';
import { ApiError } from '../errors/ApiError';
import { validated } from '../middleware/apiValidation';
import { deviceImports } from '../services/DeviceImports';

const memory=multer({storage:multer.memoryStorage(),limits:{fileSize:10*1024*1024,files:1,fields:5,fieldSize:2000}}).single('file');
const upload:RequestHandler=(req,res,next)=>memory(req,res,error=>next(error instanceof multer.MulterError&&error.code!=='LIMIT_FILE_SIZE'?new ApiError(400,'IMPORT_UPLOAD_INVALID','Загрузите один файл и проверьте настройки'):error));
const run=(action:(_req:Request,_res:Response)=>Promise<void>):RequestHandler=>(req,res,next)=>{action(req,res).catch(next);};
/** Mounted after authenticateToken. Project users may import devices. */
export function createImportV2Router(database:Sequelize):Router {
  const router=Router(),service=deviceImports(database),prefix='/:projectId/imports',history=new ImportHistory(database);
  const ids=(req:Request)=>validated(z.object({projectId:numericId,sessionId:z.string().uuid().optional()}),req.params);
  router.get(prefix,run(async(req,res)=>{const {projectId}=ids(req);res.json(await history.list(projectId,validated(importHistoryQuerySchema,req.query)));}));
  router.get(`${prefix}/retention`,run(async(req,res)=>{const {projectId}=ids(req);await history.list(projectId,importHistoryQuerySchema.parse({limit:1}));res.json(importRetention);}));
  router.get(`${prefix}/profiles`,run(async(req,res)=>{const {projectId}=ids(req),page=validated(importHistoryQuerySchema,req.query);res.json(await history.profiles(projectId,page.q,page.limit,page.offset));}));
  router.post(`${prefix}/profiles`,run(async(req,res)=>{const {projectId}=ids(req);res.status(201).json(await history.saveProfile(projectId,validated(importProfileSaveSchema,req.body),req.user!.id));}));
  router.put(`${prefix}/profiles/:profileId`,run(async(req,res)=>{const {projectId}=ids(req);res.json(await history.saveProfile(projectId,validated(importProfileSaveSchema,req.body),req.user!.id,validated(numericId,req.params.profileId)));}));
  router.post(`${prefix}/profiles/:profileId/resolve`,run(async(req,res)=>{const {projectId}=ids(req),input=validated(z.object({sessionId:z.string().uuid()}).strict(),req.body);res.json(await history.resolveProfile(projectId,validated(numericId,req.params.profileId),input.sessionId));}));
  router.post(prefix,upload,run(async(req,res)=>{
    const {projectId}=ids(req);if(!req.file)throw new ApiError(400,'IMPORT_FILE_REQUIRED','Выберите файл');
    let options:unknown={};if(req.body?.parse!==undefined){try{options=JSON.parse(req.body.parse);}catch{throw new ApiError(400,'IMPORT_PARSE_INVALID','Настройки файла должны быть JSON');}}
    const name=Buffer.from(req.file.originalname,'latin1').toString('utf8');
    res.status(201).json(await service.upload(projectId,name.includes('\uFFFD')?req.file.originalname:name,req.file.buffer,req.user!.id,validated(importParseSchema,options)));
  }));
  router.post(`${prefix}/:sessionId/retire`,run(async(req,res)=>{const {projectId,sessionId}=ids(req);validated(importSourceRetireSchema,req.body);res.json(await history.retire(projectId,sessionId!,req.user!));}));
  router.get(`${prefix}/:sessionId/reconciliation`,run(async(req,res)=>{const {projectId,sessionId}=ids(req),page=validated(importPageSchema,req.query);res.json(await service.reconciliation(projectId,sessionId!,page.limit,page.offset));}));
  router.get(`${prefix}/:sessionId/jobs/:jobId/report.xlsx`,run(async(req,res)=>{const {projectId,sessionId}=ids(req),jobId=validated(z.string().uuid(),req.params.jobId);const bytes=await history.xlsx(projectId,sessionId!,jobId);res.setHeader('Cache-Control','private, no-store');res.attachment(`import-${jobId}.xlsx`).type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(bytes);}));
  router.get(`${prefix}/:sessionId`,run(async(req,res)=>{const {projectId,sessionId}=ids(req);res.json(await service.info(projectId,sessionId!));}));
  router.post(`${prefix}/:sessionId/analyze`,run(async(req,res)=>{const {projectId,sessionId}=ids(req);res.json(await service.analyze(projectId,sessionId!,validated(importParseSchema,req.body)));}));
  router.post(`${prefix}/:sessionId/preview`,run(async(req,res)=>{const {projectId,sessionId}=ids(req),page=validated(importPageSchema,req.query);res.json(await service.preview(projectId,sessionId!,validated(importPreviewSchema,req.body),page.limit,page.offset));}));
  router.get(`${prefix}/:sessionId/preview`,run(async(req,res)=>{const {projectId,sessionId}=ids(req),page=validated(importPageSchema,req.query);res.json(await service.getPreview(projectId,sessionId!,page.limit,page.offset));}));
  router.post(`${prefix}/:sessionId/apply`,run(async(req,res)=>{const {projectId,sessionId}=ids(req);res.status(202).json(await service.apply(projectId,sessionId!,validated(importApplySchema,req.body),req.user!.id));}));
  router.get(`${prefix}/:sessionId/report`,run(async(req,res)=>{const {projectId,sessionId}=ids(req),page=validated(importPageSchema,req.query);res.json(await service.report(projectId,sessionId!,false,undefined,page.limit,page.offset));}));
  router.get(`${prefix}/:sessionId/report/download`,run(async(req,res)=>{
    const {projectId,sessionId}=ids(req),report=await service.report(projectId,sessionId!,true);
    if(!['completed','failed','cancelled'].includes(report.job.status))throw new ApiError(409,'IMPORT_REPORT_PENDING','Задание ещё выполняется');
    res.setHeader('Cache-Control','private, no-store');res.attachment(`import-${sessionId}.json`).type('application/json').send(JSON.stringify(report,null,2));
  }));
  router.get(`${prefix}/:sessionId/jobs/:jobId/report`,run(async(req,res)=>{const {projectId,sessionId}=ids(req),jobId=validated(z.string().uuid(),req.params.jobId),page=validated(importPageSchema,req.query);res.json(await service.report(projectId,sessionId!,false,jobId,page.limit,page.offset));}));
  router.get(`${prefix}/:sessionId/jobs/:jobId/report/download`,run(async(req,res)=>{
    const {projectId,sessionId}=ids(req),jobId=validated(z.string().uuid(),req.params.jobId),report=await service.report(projectId,sessionId!,true,jobId);
    if(!['completed','failed','cancelled'].includes(report.job.status))throw new ApiError(409,'IMPORT_REPORT_PENDING','Задание ещё выполняется');
    res.setHeader('Cache-Control','private, no-store');res.attachment(`import-${jobId}.json`).type('application/json').send(JSON.stringify(report,null,2));
  }));
  return router;
}
