import { Router, RequestHandler } from 'express';
import { QueryTypes, Sequelize } from 'sequelize';
import { sequelize } from '../config/database';
import { authenticateToken, requireAdmin } from '../middleware/auth';
import { validated } from '../middleware/apiValidation';
import { numericId } from '../contracts/devices';
import { maintenanceScopeSchema, maintenanceApplySchema } from '../contracts/maintenance';
import { DatabaseMaintenance } from '../services/DatabaseMaintenance';
import { defaultStorageRoot } from '../storage/config';
import { ApiError } from '../errors/ApiError';
const admin:RequestHandler=(req,res,next)=>requireAdmin(req,res,next);
export function createMaintenanceRouter(database:Sequelize=sequelize,root=defaultStorageRoot){
  const router=Router(),service=new DatabaseMaintenance(database,root);router.use(authenticateToken,admin);
  router.get('/overview',async(_req,res,next)=>{try{res.json(await service.overview());}catch(error){next(error);}});
  router.post('/preview',async(req,res,next)=>{try{res.json(await service.preview(validated(maintenanceScopeSchema,req.body), req.user!.id));}catch(error){next(error);}});
  router.post('/apply',async(req,res,next)=>{try{res.json(await service.apply(validated(maintenanceApplySchema,req.body),req.user!.id));}catch(error){next(error);}});
  router.post('/files/recover',async(_req,res,next)=>{try{res.json(await service.recoverFiles());}catch(error){next(error);}});
  return router;
}
export function createProjectRemovalRouter(database:Sequelize,root=defaultStorageRoot){
  const router=Router(),service=new DatabaseMaintenance(database,root);
  router.get('/:projectId/delete/preview',admin,async(req,res,next)=>{try{const id=validated(numericId,req.params.projectId);res.json(await service.preview({action:'project_delete',projectId:id}, req.user!.id));}catch(error){next(error);}});
  router.delete('/:projectId',admin,async(req,res,next)=>{try{const id=validated(numericId,req.params.projectId),body=validated(maintenanceApplySchema.omit({scope:true}),req.body);res.json(await service.apply({...body,scope:{action:'project_delete',projectId:id}},req.user!.id));}catch(error){next(error);}});
  return router;
}
async function canonical(database:Sequelize){
  const history=await database.query("SELECT name FROM sqlite_master WHERE type='table' AND name='schema_migrations'",{type:QueryTypes.SELECT});
  const columns=await database.query<{name:string}>('PRAGMA table_info(device_references)',{type:QueryTypes.SELECT});
  return history.length>0||columns.some(column=>column.name==='dataCategory');
}
/** A migrated database must never reach the old PRAGMA-OFF table wipes. */
export function databaseMaintenanceCompatibility(database:Sequelize,root=defaultStorageRoot):RequestHandler{
  const service=new DatabaseMaintenance(database,root);
  return(req,res,next)=>{(async()=>{if(!await canonical(database)){next();return;}const overview=await service.overview();
    if(req.method==='GET'&&req.path==='/tables'){res.json({success:true,tables:overview.tables.map(row=>row.name),counts:overview.tables});return;}
    throw new ApiError(410,'LEGACY_OPERATION_RETIRED','Используйте административный предпросмотр и проектную очистку API v2');
  })().catch(next);};
}
export function projectRemovalCompatibility(database:Sequelize,root=defaultStorageRoot):RequestHandler{
  const service=new DatabaseMaintenance(database,root);
  return(req,res,next)=>{if(req.method!=='DELETE'||req.query.force!=='true'||!/^\/\d+\/?$/.test(req.path)){next();return;}
    (async()=>{if(!await canonical(database)){next();return;}admin(req,res,error=>{if(error){next(error);return;}(async()=>{const id=validated(numericId,req.path.split('/')[1]),body=validated(maintenanceApplySchema.omit({scope:true}),req.body);res.json(await service.apply({...body,scope:{action:'project_delete',projectId:id}},req.user!.id));})().catch(next);});})().catch(next);
  };
}
