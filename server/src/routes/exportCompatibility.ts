import { Request, RequestHandler, Response, Router } from 'express';
import { QueryTypes, Sequelize } from 'sequelize';
import { z } from 'zod';
import { validated } from '../middleware/apiValidation';
import { numericId } from '../contracts/devices';
import { projectExportSchema } from '../contracts/exports';
import { ApiError } from '../errors/ApiError';
import { ProjectAccess } from '../services/ProjectAccess';
import { projectExports } from '../services/ProjectExports';
/** Migrated requests cannot execute the global, client-trusting old exporters. */
export function createExportCompatibility(database:Sequelize):RequestHandler{
  const router=Router(),service=projectExports(database),access=new ProjectAccess(database);
  const context=(req:Request)=>{const raw=[req.query.projectId,req.body?.projectId].filter(value=>value!==undefined);if(!raw.length)throw new ApiError(400,'PROJECT_REQUIRED','Укажите projectId');const ids=raw.map(value=>validated(numericId,value));if(ids.some(id=>id!==ids[0]))throw new ApiError(400,'PROJECT_CONTEXT_CONFLICT','Контекст проекта не совпадает');return ids[0];};
  const scope=(req:Request)=>req.body?.scope??(req.body?.deviceIds?{mode:'selected',deviceIds:req.body.deviceIds}:req.body?.devices?{mode:'selected',deviceIds:Array.isArray(req.body.devices)?req.body.devices.map((row:{id?:number;device?:{id?:number}})=>row?.device?.id??row?.id):[]}:req.body?.filter?{mode:'filter',filter:req.body.filter}:{mode:'all'});
  const run=(kind:'devices'|'signals'|'questionnaire',format:'xlsx'|'pdf'|'docx'):RequestHandler=>async(req:Request,res:Response,next)=>{try{
    const projectId=context(req); await access.require(projectId, req.user?.id, 'read');
    const columns=req.body?.columns===undefined?undefined:validated(z.array(z.string()),req.body.columns);
    const includePlc=req.body?.include_plc===undefined?false:validated(z.boolean(),req.body.include_plc);
    if(columns&&includePlc&&!columns.includes('plc'))columns.push('plc');
    const chosen=kind==='questionnaire'?req.body?.format==='word'?'docx':req.body?.format??format:format;
    const input=validated(projectExportSchema,{kind,format:chosen,scope:scope(req),...(kind==='signals'&&columns?{columns}:{})});
    const file=await service.generate(projectId,input);res.setHeader('Cache-Control','private, no-store');res.attachment(file.filename).type(file.mimeType).send(file.buffer);
  }catch(error){next(error);}};
  router.get('/excel',run('devices','xlsx'));router.post('/signals',run('signals','xlsx'));router.post('/signals/pdf',run('signals','pdf'));router.post('/questionnaire',run('questionnaire','docx'));
  router.use((_req,_res,next)=>next(new ApiError(404,'NOT_FOUND','Маршрут экспорта не найден')));
  return(req,res,next)=>{(async()=>{const history=await database.query("SELECT name FROM sqlite_master WHERE type='table' AND name='schema_migrations'",{type:QueryTypes.SELECT});const columns=await database.query<{name:string}>('PRAGMA table_info(device_references)',{type:QueryTypes.SELECT});if(!history.length&&!columns.some(column=>column.name==='dataCategory')){next();return;}if(!history.length||!(await database.query('SELECT version FROM schema_migrations WHERE version=6',{type:QueryTypes.SELECT})).length)throw new ApiError(503,'MIGRATION_REQUIRED','Экспорт требует канонической модели устройств');router(req,res,next);})().catch(next);};
}
