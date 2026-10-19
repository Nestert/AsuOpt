import { z } from 'zod';
import { wiringDeleteApplySchema,wiringEntityKindSchema } from '../../../../server/src/contracts/wiring';
import { wiringRecordKey } from './wiringWriteState';
const uuid=z.string().uuid().overwrite(value=>value.toLowerCase());
const envelope=z.object({projectId:z.number().int().positive(),kind:wiringEntityKindSchema,id:uuid,action:z.literal('remove'),body:wiringDeleteApplySchema}).strict();
export type WiringDeleteRequest=z.infer<typeof envelope>;
function parse(value:unknown,project:number){const input=envelope.parse(value);if(input.projectId!==project)throw new Error('Project mismatch');return input;}
export function saveWiringDelete(project:number,request:WiringDeleteRequest){
 const input=parse(request,project);
 try{sessionStorage.setItem(wiringRecordKey(project,input.body.requestKey,'delete'),JSON.stringify(input));}
 catch{throw new Error('Не удалось сохранить запрос в этой вкладке. Удаление не отправлено.');}
 return input;
}
export function readWiringDelete(project:number,key:string|null){
 if(key===null)return{request:undefined,issue:undefined};
 try{const request=parse(JSON.parse(sessionStorage.getItem(wiringRecordKey(project,key,'delete'))??'null'),project);if(request.body.requestKey!==uuid.parse(key))throw new Error('Key mismatch');return{request,issue:undefined};}
 catch{return{request:undefined,issue:'Сохранённый запрос удаления недоступен в этой вкладке. Проверьте объект и историю перед новым удалением.'};}
}
export function forgetWiringDelete(project:number,key:string){try{sessionStorage.removeItem(wiringRecordKey(project,key,'delete'));}catch{/* The confirmed server receipt remains authoritative. */}}
