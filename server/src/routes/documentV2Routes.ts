import { NextFunction, Request, RequestHandler, Response, Router } from 'express';
import multer from 'multer';
import { QueryTypes, Sequelize } from 'sequelize';
import { z } from 'zod';
import { createDocumentSchema, deleteDocumentSchema, documentListSchema, documentVersionSchema, updateDocumentSchema } from '../contracts/documents';
import { numericId } from '../contracts/devices';
import { pdfGraphicsImageQuerySchema, pdfGraphicsPageSchema, pdfGraphicsQuerySchema, pdfTextSearchQuerySchema } from '../contracts/pdfInspection';
import { ApiError } from '../errors/ApiError';
import { isReadMethod } from '../middleware/projectAccess';
import { ProjectAccess } from '../services/ProjectAccess';
import { validated } from '../middleware/apiValidation';
import { documentStorage } from '../services/DocumentStorage';
import { comparePdfGraphics, renderPdfGraphics, renderPdfPage, searchPdf } from '../services/PdfInspection';
import { defaultStorageRoot } from '../storage/config';

const memoryUpload=multer({storage:multer.memoryStorage(),limits:{fileSize:50*1024*1024,files:1,fields:10,fieldSize:20000}}).single('file');
const upload:RequestHandler=(req,res,next)=>memoryUpload(req,res,error=>{
  if (error instanceof multer.MulterError && error.code!=='LIMIT_FILE_SIZE') next(new ApiError(400,'DOCUMENT_UPLOAD_INVALID','Загрузите один файл и проверьте поля формы'));
  else next(error);
});
const run=(action:(_req:Request,_res:Response)=>Promise<void>):RequestHandler=>(req,res,next)=>{action(req,res).catch(next);};

/** Mounted behind JWT authentication by both v2 and the compatibility router. */
export function createDocumentV2Router(database:Sequelize,root=defaultStorageRoot,legacy=false):Router {
  const router=Router(),storage=documentStorage(database,root),prefix=legacy?'':'/:projectId/documents';
  const access = new ProjectAccess(database);
  const ids=async (req:Request)=>{
    const contexts=[req.params.projectId,req.query.projectId,req.body?.projectId].filter(value=>value!==undefined);
    if (!contexts.length) throw new ApiError(400,'PROJECT_REQUIRED','Укажите projectId');
    const projects=contexts.map(value=>validated(numericId,value));
    if (projects.some(id=>id!==projects[0])) throw new ApiError(400,'PROJECT_CONTEXT_CONFLICT','Контекст проекта в запросе не совпадает');
    if (legacy) await access.require(projects[0], req.user?.id, isReadMethod(req.method) ? 'read' : 'edit');
    return {projectId:projects[0],documentId:req.params.documentId?validated(numericId,req.params.documentId):undefined};
  };
  const input=(req:Request)=>{const body={...req.body};delete body.projectId;if (body.expectedUpdatedAt==='null') body.expectedUpdatedAt=null;return body;};
  const options=(req:Request)=>{const query={...req.query};delete query.projectId;return validated(documentListSchema,{...query,...(legacy && query.limit===undefined?{limit:100}:{})});};
  const sendPage=(req:Request,res:Response,page:{items:unknown[];total:number;limit:number;offset:number})=>{
    if (legacy && req.query.limit===undefined && req.query.offset===undefined) {res.setHeader('X-Items-Limited',String(page.total>page.items.length));res.json(page.items);}
    else res.json(page);
  };
  router.get(prefix||'/',run(async(req,res)=>{const {projectId}=await ids(req);sendPage(req,res,await storage.list(projectId,options(req)));}));
  router.post(prefix||'/',upload,run(async(req,res)=>{
    const {projectId}=await ids(req),body=validated(createDocumentSchema,input(req));
    const result=await storage.create(projectId,body,req.file!,req.user!.id);res.status(201).json(legacy?{...result.document,versions:[result.version]}:result);
  }));
  router.get(`${prefix}/:documentId`,run(async(req,res)=>{const {projectId,documentId}=await ids(req);res.json(await storage.detail(projectId,documentId!));}));
  router.put(`${prefix}/:documentId`,run(async(req,res)=>{const {projectId,documentId}=await ids(req);res.json(await storage.update(projectId,documentId!,validated(updateDocumentSchema,input(req))));}));
  router.get(`${prefix}/:documentId/versions`,run(async(req,res)=>{const {projectId,documentId}=await ids(req);sendPage(req,res,await storage.versions(projectId,documentId!,options(req)));}));
  router.post(`${prefix}/:documentId/versions`,upload,run(async(req,res)=>{
    const {projectId,documentId}=await ids(req),body=validated(documentVersionSchema,input(req));
    const result=await storage.addVersion(projectId,documentId!,body,req.file!,req.user!.id);res.status(201).json(legacy?result.version:result);
  }));
  router.get(`${prefix}/:documentId/versions/:versionId/download`,run(async(req,res)=>{
    const {projectId,documentId}=await ids(req),versionId=validated(numericId,req.params.versionId),result=await storage.download(projectId,documentId!,versionId);
    res.setHeader('Cache-Control','private, no-store');res.setHeader('X-Content-Type-Options','nosniff');
    res.download(result.file,result.filename,error=>{if(!error) return;if(res.headersSent) res.destroy(error);else res.status(409).json({error:{code:'DOCUMENT_DOWNLOAD_FAILED',message:'Не удалось скачать файл версии',requestId:req.requestId}});});
  }));
  router.get(`${prefix}/:documentId/versions/:versionId/comparison`,run(async(req,res)=>{
    const {projectId,documentId}=await ids(req),versionId=validated(numericId,req.params.versionId);
    await storage.detail(projectId,documentId!);
    const [version]=await database.query<{id:number}>('SELECT id FROM document_versions WHERE id=:versionId AND document_id=:documentId',{replacements:{versionId,documentId},type:QueryTypes.SELECT});
    if (!version) throw new ApiError(404,'VERSION_NOT_FOUND','Версия не найдена в документе');
    const [comparison]=await database.query<{id:number}>('SELECT id FROM document_comparisons WHERE document_id=:documentId AND target_version_id=:versionId ORDER BY id DESC LIMIT 1',{replacements:{documentId,versionId},type:QueryTypes.SELECT});
    res.json(comparison?await storage.comparisons.get(projectId,documentId!,comparison.id):null);
  }));
  router.get(`${prefix}/:documentId/comparisons/:comparisonId/download`,run(async(req,res)=>{
    const {projectId,documentId}=await ids(req),comparisonId=validated(numericId,req.params.comparisonId);
    validated(z.enum(['txt']),req.query.format??'txt');
    const comparison=await storage.comparisons.get(projectId,documentId!,comparisonId);
    if (!['DONE','PARTIAL','UNAVAILABLE'].includes(comparison.status)) throw new ApiError(409,'COMPARISON_NOT_READY','Отчёт ещё не готов');
    res.setHeader('Cache-Control','private, no-store');res.attachment(`comparison-${comparisonId}.txt`).type('text/plain').send(comparison.reportText??'');
  }));
  if (legacy) router.get(`${prefix}/:documentId/comparisons/:comparisonId`,run(async(req,res)=>{const {projectId,documentId}=await ids(req);res.json(await storage.comparisons.get(projectId,documentId!,validated(numericId,req.params.comparisonId)));}));
  if (!legacy) {
    const inspect = (action: (_req: Request, _res: Response, _signal: globalThis.AbortSignal) => Promise<void>): RequestHandler =>
      (req, res, next) => {
        const controller = new globalThis.AbortController();
        res.once('close', () => controller.abort());
        res.set('Cache-Control', 'private, no-store');
        void action(req, res, controller.signal).catch(error => { if (!controller.signal.aborted) next(error); });
      };
    const source = async (projectId: number, documentId: number, versionId: number) => {
      const version = await storage.download(projectId, documentId, versionId);
      if (!version.filename.toLowerCase().endsWith('.pdf')) throw new ApiError(409, 'PDF_VERSION_REQUIRED', 'Выберите версию PDF');
      return version.file;
    };
    const pair = async (req: Request) => {
      const { projectId, documentId } = await ids(req);
      const comparisonId = validated(numericId, req.params.comparisonId);
      const versions = await storage.comparisons.versionPair(projectId, documentId!, comparisonId);
      return Promise.all([
        source(projectId, documentId!, versions.baseVersionId),
        source(projectId, documentId!, versions.targetVersionId),
      ]);
    };
    router.get(`${prefix}/:documentId/versions/:versionId/text-search`, inspect(async (req, res, signal) => {
      const query = validated(pdfTextSearchQuerySchema, req.query);
      const { projectId, documentId } = await ids(req), versionId = validated(numericId, req.params.versionId);
      res.json(await searchPdf(await source(projectId, documentId!, versionId), query, signal));
    }));
    router.get(`${prefix}/:documentId/versions/:versionId/preview/:page`, inspect(async (req, res, signal) => {
      const page = validated(pdfGraphicsPageSchema, req.params.page);
      const { projectId, documentId } = await ids(req), versionId = validated(numericId, req.params.versionId);
      const png = await renderPdfPage(await source(projectId, documentId!, versionId), page, signal);
      res.type('png').set('X-Content-Type-Options', 'nosniff').send(png);
    }));
    router.get(`${prefix}/:documentId/comparisons/:comparisonId/graphics`, inspect(async (req, res, signal) => {
      const query = validated(pdfGraphicsQuerySchema, req.query);
      const [base, target] = await pair(req);
      res.json(await comparePdfGraphics(base, target, query, signal));
    }));
    router.get(`${prefix}/:documentId/comparisons/:comparisonId/graphics/:page`, inspect(async (req, res, signal) => {
      const page = validated(pdfGraphicsPageSchema, req.params.page);
      const { layer } = validated(pdfGraphicsImageQuerySchema, req.query);
      const [base, target] = await pair(req);
      const png = await renderPdfGraphics(base, target, page, layer, signal);
      res.type('png').set('X-Content-Type-Options', 'nosniff').send(png);
    }));
  }
  router.delete(`${prefix}/:documentId`,run(async(req,res)=>{const {projectId,documentId}=await ids(req),body=validated(deleteDocumentSchema,input(req));res.json(await storage.remove(projectId,documentId!,body.expectedUpdatedAt));}));
  return router;
}

export function documentCompatibility(database:Sequelize,root=defaultStorageRoot):RequestHandler {
  const router=createDocumentV2Router(database,root,true);
  return (req:Request,res:Response,next:NextFunction)=>{
    (async()=>{
      const tables=await database.query("SELECT name FROM sqlite_master WHERE type='table' AND name='schema_migrations'",{type:QueryTypes.SELECT});
      const columns=await database.query<{name:string}>('PRAGMA table_info(device_references)',{type:QueryTypes.SELECT});
      if (!tables.length && !columns.some(column=>column.name==='dataCategory')) {next();return;}
      // Intermediate or damaged migration history must never re-enable the old
      // nontransactional writer on a canonical database.
      if (!tables.length || !(await database.query('SELECT version FROM schema_migrations WHERE version=10',{type:QueryTypes.SELECT})).length) throw new ApiError(503,'MIGRATION_REQUIRED','Для работы с документами требуется миграция 010');
      router(req,res,next);
    })().catch(next);
  };
}
