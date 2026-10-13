import * as contract from '../../../../server/src/contracts/wiring';
import { nullableText,nullableNote } from '../ioPlacement/editorHelpers';
import type { WireRow } from './api';
import type { WiringWriteRequest } from './wiringWriteState';
export type WiringEditorKind='cable'|'core'|'strip'|'point';
/** Pick editable fields explicitly; immutable point ownership never enters a patch. */
export function wiringEditorRequest(projectId:number,kind:WiringEditorKind,values:Record<string,unknown>,requestKey:string,snapshot?:WireRow,parentId?:string):WiringWriteRequest{
 const fields={label:values.label,description:nullableNote(values.description)},version={requestKey,expectedUpdatedAt:snapshot?.updatedAt};
 switch(kind){
  case 'cable':{
   const content={...fields,manufacturer:nullableText(values.manufacturer),article:nullableText(values.article),lengthM:values.lengthM??null,lengthSource:nullableNote(values.lengthSource)};
   return snapshot?{projectId,kind,action:'patch',id:snapshot.id,body:contract.cablePatchSchema.parse({...version,changes:content})}:{projectId,kind,action:'create',body:contract.cableCreateSchema.parse({requestKey,content,cores:[]})};
  }
  case 'core':{
   const content={...fields,kind:values.kind,color:nullableText(values.color),sectionMm2:values.sectionMm2??null};
   return snapshot?{projectId,kind,action:'patch',id:snapshot.id,body:contract.cableCorePatchSchema.parse({...version,changes:content})}:{projectId,kind,action:'create',parentId:parentId!,body:contract.cableCoreCreateSchema.parse({requestKey,content})};
  }
  case 'strip':{
   const content={...fields,cabinetId:values.cabinetId??null,location:nullableText(values.location)};
   return snapshot?{projectId,kind,action:'patch',id:snapshot.id,body:contract.terminalStripPatchSchema.parse({...version,changes:content})}:{projectId,kind,action:'create',body:contract.terminalStripCreateSchema.parse({requestKey,content})};
  }
  case 'point':{
   if(snapshot)return{projectId,kind,action:'patch',id:snapshot.id,body:contract.wiringPointPatchSchema.parse({...version,changes:fields})};
   const owner=values.kind==='device'?{deviceId:values.deviceId}:values.kind==='channel'?{channelId:values.channelId}:values.kind==='terminal'?{stripId:values.stripId}:values.kind==='junction'?{cabinetId:values.cabinetId??null}:{};
   return{projectId,kind,action:'create',body:contract.wiringPointCreateSchema.parse({requestKey,content:{...fields,kind:values.kind,...owner}})};
  }
 }
}
export function wiringOwnerFields(kind:WiringEditorKind,values:Record<string,unknown>,editing:boolean){
 if(kind==='strip'||(kind==='point'&&!editing&&values.kind==='junction'))return['cabinetId'];
 if(kind==='point'&&!editing)return values.kind==='device'?['deviceId']:values.kind==='channel'?['channelId']:values.kind==='terminal'?['stripId']:[];
 return[];
}
