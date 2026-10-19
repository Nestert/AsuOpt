import { z } from 'zod';
import * as contract from '../../../../server/src/contracts/wiring';
export type WiringWriteRequest =
 | {projectId:number;kind:'cable';action:'create';body:contract.CableCreate}
 | {projectId:number;kind:'cable';action:'patch';id:string;body:contract.CablePatch}
 | {projectId:number;kind:'core';action:'create';parentId:string;body:contract.CableCoreCreate}
 | {projectId:number;kind:'core';action:'patch';id:string;body:contract.CableCorePatch}
 | {projectId:number;kind:'strip';action:'create';body:contract.TerminalStripCreate}
 | {projectId:number;kind:'strip';action:'patch';id:string;body:contract.TerminalStripPatch}
 | {projectId:number;kind:'point';action:'create';body:contract.WiringPointCreate}
 | {projectId:number;kind:'point';action:'patch';id:string;body:contract.WiringPointPatch}
 | {projectId:number;kind:'connection';action:'create';body:contract.WireConnectionCreate}
 | {projectId:number;kind:'connection';action:'patch';id:string;body:contract.WireConnectionPatch}
 | {projectId:number;kind:'circuit';action:'create';body:contract.WiringCircuitCreate}
 | {projectId:number;kind:'circuit';action:'patch';id:string;body:contract.WiringCircuitPatch};
const uuid=z.string().uuid().overwrite(value=>value.toLowerCase());
const envelope=z.object({projectId:z.number().int().positive(),kind:contract.wiringEntityKindSchema,action:z.enum(['create','patch']),id:uuid.optional(),parentId:uuid.optional(),body:z.unknown()}).strict();
function parse(value:unknown,project:number):WiringWriteRequest{
 const input=envelope.parse(value);if(input.projectId!==project)throw new Error('Project mismatch');
 if(input.action==='patch'){
  if(!input.id||input.parentId)throw new Error('Invalid patch target');
  const target={projectId:project,action:'patch' as const,id:input.id};
  switch(input.kind){
   case 'cable':return{...target,kind:input.kind,body:contract.cablePatchSchema.parse(input.body)};
   case 'core':return{...target,kind:input.kind,body:contract.cableCorePatchSchema.parse(input.body)};
   case 'strip':return{...target,kind:input.kind,body:contract.terminalStripPatchSchema.parse(input.body)};
   case 'point':return{...target,kind:input.kind,body:contract.wiringPointPatchSchema.parse(input.body)};
   case 'connection':return{...target,kind:input.kind,body:contract.wireConnectionPatchSchema.parse(input.body)};
   case 'circuit':return{...target,kind:input.kind,body:contract.wiringCircuitPatchSchema.parse(input.body)};
  }
 }
 if(input.id)throw new Error('Invalid create target');
 if(input.kind==='core'){if(!input.parentId)throw new Error('Missing cable parent');return{projectId:project,kind:'core',action:'create',parentId:input.parentId,body:contract.cableCoreCreateSchema.parse(input.body)};}
 if(input.parentId)throw new Error('Invalid create parent');
 const target={projectId:project,action:'create' as const};
 switch(input.kind){
  case 'cable':return{...target,kind:input.kind,body:contract.cableCreateSchema.parse(input.body)};
  case 'strip':return{...target,kind:input.kind,body:contract.terminalStripCreateSchema.parse(input.body)};
  case 'point':return{...target,kind:input.kind,body:contract.wiringPointCreateSchema.parse(input.body)};
  case 'connection':return{...target,kind:input.kind,body:contract.wireConnectionCreateSchema.parse(input.body)};
  case 'circuit':return{...target,kind:input.kind,body:contract.wiringCircuitCreateSchema.parse(input.body)};
 }
}
export function wiringRecordKey(project:number,key:string,action:'write'|'delete'='write'){
 const owner:unknown=JSON.parse(localStorage.getItem('user')??'null');
 if(!owner||typeof owner!=='object'||!('id' in owner)||!Number.isSafeInteger(owner.id)||Number(owner.id)<=0)throw new Error('Unknown session owner');
 return `asuopt:wiring:${owner.id}:${project}:${action}:${uuid.parse(key)}`;
}
export function saveWiringWrite(project:number,request:WiringWriteRequest){
 const body=parse(request,project);
 try{sessionStorage.setItem(wiringRecordKey(project,body.body.requestKey),JSON.stringify(body));}
 catch{throw new Error('Не удалось сохранить запрос в этой вкладке. Изменения не отправлены.');}
 return body;
}
export function readWiringWrite(project:number,key:string|null){
 if(key===null)return{request:undefined,issue:undefined};
 try{const request=parse(JSON.parse(sessionStorage.getItem(wiringRecordKey(project,key))??'null'),project);if(request.body.requestKey!==uuid.parse(key))throw new Error('Key mismatch');return{request,issue:undefined};}
 catch{return{request:undefined,issue:'Сохранённый запрос проводки недоступен в этой вкладке. Проверьте объект и историю перед новым изменением.'};}
}
export function forgetWiringWrite(project:number,key:string){try{sessionStorage.removeItem(wiringRecordKey(project,key));}catch{/* The confirmed server response remains authoritative. */}}
