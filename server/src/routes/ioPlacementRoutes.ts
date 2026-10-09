import { IoPlacementProposals } from '../services/IoPlacementProposals';
import { ioProposalPreviewSchema, ioProposalApplySchema } from '../contracts/ioProposal';
import { IoPlacementExports } from '../services/IoPlacementExports';
import { Router,Request,Response,RequestHandler } from 'express';
import { Sequelize } from 'sequelize';
import { z } from 'zod';
import { numericId } from '../contracts/devices';
import * as io from '../contracts/ioPlacement';
import { validated } from '../middleware/apiValidation';
import { IoPlacementStructure } from '../services/IoPlacementStructure';
import { IoPlacementChannels } from '../services/IoPlacementChannels';
import { IoPlacementSummary } from '../services/IoPlacementSummary';
const uuid=z.string().uuid().transform(value=>value.toLowerCase());
const run=(action:(_req:Request,_res:Response)=>Promise<unknown>):RequestHandler=>(req,res,next)=>{action(req,res).catch(next);};
/** Authentication and actor are supplied by the parent project router. */
export function createIoPlacementRouter(database:Sequelize){
  const router=Router(),structure=new IoPlacementStructure(database),channels=new IoPlacementChannels(database),summary=new IoPlacementSummary(database),exports=new IoPlacementExports(database),proposals=new IoPlacementProposals(database),prefix='/:projectId/io';
  const project=(req:Request)=>validated(numericId,req.params.projectId),id=(req:Request)=>validated(uuid,req.params.id),actor=(req:Request)=>req.user!.id;
  for(const [path,kind,parentField]of [['cabinets','cabinet',null],['controllers','controller','cabinetId'],['stations','station','controllerId'],['modules','module','stationId'],['module-definitions','definition',null]] as const){
    router.get(prefix+'/'+path,run(async(req,res)=>{const input=parentField==='cabinetId'?validated(io.ioListSchema.extend({cabinetId:uuid.optional()}),req.query):parentField==='controllerId'?validated(io.ioListSchema.extend({controllerId:uuid.optional()}),req.query):parentField==='stationId'?validated(io.ioListSchema.extend({stationId:uuid.optional()}),req.query):validated(io.ioListSchema,req.query),parentId=parentField?input[parentField] as string|undefined:undefined;res.json(await structure.list(project(req),kind,io.ioListSchema.parse({q:input.q,limit:input.limit,offset:input.offset}),parentId));}));
    router.get(prefix+'/'+path+'/:id',run(async(req,res)=>res.json(await structure.get(project(req),kind,id(req)))));
    if(kind!=='definition')router.post(prefix+'/'+path+'/:id/remove',run(async(req,res)=>res.json(await structure.remove(project(req),kind,id(req),validated(io.placementDeleteSchema,req.body),actor(req)))));
  }
  router.post(prefix+'/cabinets',run(async(req,res)=>res.status(201).json(await structure.createCabinet(project(req),validated(io.cabinetCreateSchema,req.body),actor(req)))));
  router.put(prefix+'/cabinets/:id',run(async(req,res)=>res.json(await structure.updateCabinet(project(req),id(req),validated(io.cabinetPatchSchema,req.body),actor(req)))));
  router.post(prefix+'/controllers',run(async(req,res)=>res.status(201).json(await structure.createController(project(req),validated(io.controllerCreateSchema,req.body),actor(req)))));
  router.put(prefix+'/controllers/:id',run(async(req,res)=>res.json(await structure.updateController(project(req),id(req),validated(io.controllerPatchSchema,req.body),actor(req)))));
  router.put(prefix+'/controllers/:id/reserve',run(async(req,res)=>res.json(await structure.setReserve(project(req),id(req),validated(io.controllerReserveSchema,req.body),actor(req)))));
  router.post(prefix+'/stations',run(async(req,res)=>res.status(201).json(await structure.createStation(project(req),validated(io.stationCreateSchema,req.body),actor(req)))));
  router.put(prefix+'/stations/:id',run(async(req,res)=>res.json(await structure.updateStation(project(req),id(req),validated(io.stationPatchSchema,req.body),actor(req)))));
  router.get(prefix+'/stations/:id/slots',run(async(req,res)=>res.json(await structure.slots(project(req),id(req)))));
  router.post(prefix+'/stations/:id/slots',run(async(req,res)=>res.status(201).json(await structure.createSlot(project(req),id(req),validated(io.slotCreateSchema,req.body),actor(req)))));
  router.post(prefix+'/slots/:id/remove',run(async(req,res)=>res.json(await structure.removeSlot(project(req),id(req),validated(io.placementDeleteSchema,req.body),actor(req)))));
  router.put(prefix+'/slots/:id',run(async(req,res)=>res.json(await structure.updateSlot(project(req),id(req),validated(io.slotPatchSchema,req.body),actor(req)))));
  router.post(prefix+'/module-definitions',run(async(req,res)=>{const input=validated(io.moduleDefinitionCreateSchema,req.body);res.status(201).json(await structure.createDefinition(project(req),input.content,actor(req)));}));
  router.get(prefix+'/module-definitions/:id/versions',run(async(req,res)=>res.json(await structure.versions(project(req),id(req),validated(io.ioListSchema,req.query)))));
  router.get(prefix+'/module-versions/:id',run(async(req,res)=>res.json(await structure.db.read(project(req),transaction=>structure.definitionVersion(project(req),id(req),transaction)))));
  router.post(prefix+'/module-definitions/:id/versions',run(async(req,res)=>res.status(201).json(await structure.publishDefinition(project(req),id(req),validated(io.moduleDefinitionPublishSchema,req.body),actor(req)))));
  router.put(prefix+'/module-definitions/:id/archive',run(async(req,res)=>res.json(await structure.archiveDefinition(project(req),id(req),validated(io.moduleDefinitionArchiveSchema,req.body),actor(req)))));
  router.post(prefix+'/modules/install/preview',run(async(req,res)=>res.json(await structure.previewInstall(project(req),validated(io.moduleInstallPreviewSchema,req.body)))));
  router.post(prefix+'/modules/install/apply',run(async(req,res)=>res.json(await structure.install(project(req),validated(io.moduleInstallApplySchema,req.body),actor(req)))));
  router.put(prefix+'/modules/:id',run(async(req,res)=>res.json(await structure.updateModule(project(req),id(req),validated(io.modulePatchSchema,req.body),actor(req)))));
  router.get(prefix+'/channels',run(async(req,res)=>res.json(await channels.list(project(req),validated(io.channelListSchema,req.query)))));
  router.get(prefix+'/instances/:id/assignment',run(async(req,res)=>res.json(await channels.forInstance(project(req),id(req)))));
  router.get(prefix+'/channels/:id',run(async(req,res)=>res.json(await channels.get(project(req),id(req)))));
  router.post(prefix+'/assignments/preview',run(async(req,res)=>res.json(await channels.preview(project(req),validated(io.channelAssignmentPreviewSchema,req.body)))));
  router.post(prefix+'/assignments/apply',run(async(req,res)=>res.json(await channels.assign(project(req),validated(io.channelAssignmentApplySchema,req.body),actor(req)))));
  router.post(prefix+'/assignments/:id/unassign/preview',run(async(req,res)=>res.json(await channels.previewUnassign(project(req),id(req),validated(io.channelUnassignPreviewSchema,req.body)))));
  router.post(prefix+'/assignments/:id/unassign',run(async(req,res)=>res.json(await channels.unassign(project(req),id(req),validated(io.channelUnassignSchema,req.body),actor(req)))));
  router.put(prefix+'/assignments/:id/pin',run(async(req,res)=>res.json(await channels.pin(project(req),id(req),validated(io.channelPinSchema,req.body),actor(req)))));
  router.post(prefix+'/proposals/preview',run(async(req,res)=>res.json(await proposals.preview(project(req),validated(ioProposalPreviewSchema,req.body)))));
  router.post(prefix+'/proposals/apply',run(async(req,res)=>res.json(await proposals.apply(project(req),validated(ioProposalApplySchema,req.body),actor(req)))));
  router.post(prefix+'/export/preview',run(async(req,res)=>res.json(await exports.preview(project(req),validated(io.ioExportSchema,req.body)))));
  router.post(prefix+'/export',run(async(req,res)=>{const file=await exports.generate(project(req),validated(io.ioExportSchema,req.body));res.setHeader('Cache-Control','private, no-store');res.attachment(file.filename).type(file.mimeType).send(file.buffer);}));
  router.get(prefix+'/summary',run(async(req,res)=>res.json(await summary.summary(project(req)))));
  router.get(prefix+'/audit',run(async(req,res)=>{const input=validated(io.ioListSchema.extend({entityKind:z.enum(['cabinet','controller','station','slot','module','definition','assignment']).optional(),entityId:uuid.optional()}),req.query);res.json(await summary.audit(project(req),io.ioListSchema.parse({q:input.q,limit:input.limit,offset:input.offset}),input.entityKind,input.entityId));}));
  return router;
}
