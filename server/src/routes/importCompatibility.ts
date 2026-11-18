import { Request, RequestHandler, Response, Router } from 'express';
import multer from 'multer';
import { QueryTypes, Sequelize } from 'sequelize';
import { z } from 'zod';
import { ApiError } from '../errors/ApiError';
import { validated } from '../middleware/apiValidation';
import { deviceShape, kipShape, numericId, zraShape } from '../contracts/devices';
import { importApplySchema, importParseSchema, importPreviewSchema } from '../contracts/imports';
import { ProjectAccess } from '../services/ProjectAccess';
import { isReadMethod } from '../middleware/projectAccess';
import { deviceImports } from '../services/DeviceImports';
import { ProjectDeviceReader } from '../services/ProjectDeviceReader';

/** Legacy device payloads use the same preview/queue; no migrated request may
 * fall through to the previous nontransactional model writers. */
export function createImportCompatibility(database:Sequelize):RequestHandler {
  const router=Router(),imports=deviceImports(database),access=new ProjectAccess(database);
  const memory=multer({storage:multer.memoryStorage(),limits:{fileSize:10*1024*1024,files:1,fields:20,fieldSize:20000}}).single('file');
  const upload:RequestHandler=(req,res,next)=>memory(req,res,error=>next(error instanceof multer.MulterError&&error.code!=='LIMIT_FILE_SIZE'?new ApiError(400,'IMPORT_UPLOAD_INVALID','Загрузите один файл и проверьте поля'):error));
  const run=(action:(_req:Request,_res:Response)=>Promise<void>):RequestHandler=>(req,res,next)=>{action(req,res).catch(next);};
  const project=async (req:Request)=>{
    const contexts=[req.query.projectId,req.body?.projectId].filter(value=>value!==undefined);
    if(!contexts.length)throw new ApiError(400,'PROJECT_REQUIRED','Укажите projectId');
    const values=contexts.map(value=>validated(numericId,value));
    if(values.some(id=>id!==values[0]))throw new ApiError(400,'PROJECT_CONTEXT_CONFLICT','Контекст проекта в запросе не совпадает');
    await access.require(values[0], req.user?.id, isReadMethod(req.method) ? 'read' : 'edit');
    return values[0];
  };
  const json=(value:unknown)=>{if(typeof value!=='string')return value;try{return JSON.parse(value);}catch{throw new ApiError(400,'VALIDATION_ERROR','Некорректный JSON настроек импорта');}};
  router.post('/analyze',upload,run(async(req,res)=>{
    const projectId=await project(req);if(!req.file)throw new ApiError(400,'IMPORT_FILE_REQUIRED','Выберите файл');
    const name=Buffer.from(req.file.originalname,'latin1').toString('utf8'),analysis=await imports.upload(projectId,name.includes('\uFFFD')?req.file.originalname:name,req.file.buffer,req.user!.id,validated(importParseSchema,json(req.body?.parse)??{}));
    res.json({...analysis,success:true,tempFileName:analysis.session.id,headers:analysis.table.headers,sampleData:analysis.table.rows.slice(0,3).map(row=>Object.fromEntries(analysis.table.headers.map((name,index)=>[name,row.values[index]??''])))});
  }));
  router.post(['/kip','/zra','/temp'],upload,run(async(req,res)=>{
    const projectId=await project(req),category=validated(z.enum(['kip','zra']),req.path==='/temp'?req.body?.type:req.path.slice(1));
    if(req.body?.previewToken!==undefined) {
      if(req.file)throw new ApiError(400,'IMPORT_PREVIEW_STALE','Другой файл требует нового предпросмотра');
      const body={...req.body};delete body.projectId;delete body.type;
      const input=validated(importApplySchema.extend({tempFileName:z.string().uuid()}),body),info=await imports.info(projectId,input.tempFileName);
      if(info.config?.category!==category)throw new ApiError(409,'IMPORT_CONTEXT_CONFLICT','Категория не соответствует проверенному импорту');
      res.status(202).json({success:false,state:'queued',...await imports.apply(projectId,input.tempFileName,{previewToken:input.previewToken,requestKey:input.requestKey,excludeErrorRows:input.excludeErrorRows},req.user!.id)});return;
    }
    const parse=validated(importParseSchema,json(req.body?.parse)??{});
    let id=req.body?.tempFileName??req.body?.fileName;
    if(req.file){const name=Buffer.from(req.file.originalname,'latin1').toString('utf8');id=(await imports.upload(projectId,name.includes('\uFFFD')?req.file.originalname:name,req.file.buffer,req.user!.id,parse)).session.id;}
    id=validated(z.string().uuid(),id);
    const analysis=await imports.analyze(projectId,id,parse),columns=validated(z.record(z.string(),z.union([z.string(),z.number().int().min(0).max(199)])),json(req.body?.columnMap)??{}),mapping:Record<string,number>={};
    for(const [field,column]of Object.entries(columns)) {
      const key=field.includes('.')?field:['posDesignation','deviceType','description'].includes(field)?`device.${field}`:field in (category==='kip'?kipShape:zraShape)?`${category}.${field}`:field in deviceShape?`device.${field}`:field;
      if(typeof column==='number')mapping[key]=column;
      else {const matches=analysis.table.headers.map((header,index)=>header===column?index:-1).filter(index=>index>=0);if(matches.length!==1)throw new ApiError(400,'IMPORT_MAPPING_INVALID',`Колонка «${column}» отсутствует или повторяется; используйте индекс`);mapping[key]=matches[0];}
    }
    const config=validated(importPreviewSchema,{parse,category,mapping,...(req.body.defaultDeviceType?{defaultDeviceType:req.body.defaultDeviceType}:{}),clearEmpty:req.body.clearEmpty===true||req.body.clearEmpty==='true'});
    const preview=await imports.preview(projectId,id,config);
    res.json({...preview,success:false,state:'preview',tempFileName:id,sessionId:id,message:'Предпросмотр готов. Проверьте строки и отправьте previewToken, requestKey и явный выбор исключения ошибок для применения.'});
  }));
  router.get('/stats',run(async(req,res)=>{
    const projectId=await project(req);await new ProjectDeviceReader(database).summary(projectId);
    const rows=await database.query<{dataCategory:string;count:number}>('SELECT dataCategory,COUNT(*) AS count FROM device_references WHERE project_id=:projectId GROUP BY dataCategory',{replacements:{projectId},type:QueryTypes.SELECT});res.json({success:true,projectId,stats:Object.fromEntries(rows.map(row=>[row.dataCategory,row.count]))});
  }));
  router.use((_req,_res,next)=>next(new ApiError(410,'LEGACY_OPERATION_RETIRED','Используйте проектное автоназначение API v2 и редактор общего справочника сигналов')));
  return(req,res,next)=>{
    (async()=>{
      const tables=await database.query("SELECT name FROM sqlite_master WHERE type='table' AND name='schema_migrations'",{type:QueryTypes.SELECT});
      const columns=await database.query<{name:string}>('PRAGMA table_info(device_references)',{type:QueryTypes.SELECT});
      if(!tables.length&&!columns.some(column=>column.name==='dataCategory')){next();return;}
      if(!tables.length||!(await database.query('SELECT version FROM schema_migrations WHERE version=11',{type:QueryTypes.SELECT})).length)throw new ApiError(503,'MIGRATION_REQUIRED','Для импорта требуется миграция 011');
      router(req,res,next);
    })().catch(next);
  };
}
