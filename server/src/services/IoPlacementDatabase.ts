import { randomUUID } from 'crypto';
import { Transaction, UniqueConstraintError } from 'sequelize';
import { EngineeringOperations } from './EngineeringOperations';
import { ApiError } from '../errors/ApiError';
import type { IoEntityKind, IoListInput } from '../contracts/ioPlacement';
export const ioTables={cabinet:'io_cabinets',controller:'io_controllers',station:'io_stations',module:'io_modules',definition:'io_module_definitions'} as const;
export const ioStamp=(previous?:string)=>new Date(Math.max(Date.now(),previous?Date.parse(previous)+1:0)).toISOString();
export const ioLike=(value:string)=>'%'+value.replace(/[!%_]/g,char=>'!'+char)+'%';
export class IoPlacementDatabase extends EngineeringOperations {
  async project(projectId:number,transaction:Transaction,writable=false){await super.project(projectId,transaction,writable);if(!(await this.select('SELECT version FROM schema_migrations WHERE version=18',{},transaction)).length)throw new ApiError(503,'MIGRATION_REQUIRED','Для размещения I/O требуется офлайн-миграция 018');}
  actor(actorId:number){if(!Number.isSafeInteger(actorId)||actorId<=0)throw new ApiError(401,'ACTOR_REQUIRED','Требуется авторизованный пользователь');}
  async row(projectId:number,kind:IoEntityKind|'definition'|'slot',id:string,transaction:Transaction){const table=kind==='slot'?'io_slots':ioTables[kind];const [row]=await this.select<Record<string,unknown>>(`SELECT * FROM ${table} WHERE project_id=:projectId AND id=:id`,{projectId,id},transaction);if(!row)throw new ApiError(404,'IO_ENTITY_NOT_FOUND','Объект размещения не найден в проекте');return row;}
  stale(row:Record<string,unknown>,expected:string){if(row.updated_at!==expected)throw new ApiError(409,'IO_ENTITY_CHANGED','Объект изменён другим запросом. Обновите данные');}
  async patch(table:string,projectId:number,id:string,fields:Record<string,unknown>,transaction:Transaction){await this.execute(`UPDATE ${table} SET ${Object.keys(fields).map(key=>key+'=:'+key).join(',')} WHERE project_id=:projectId AND id=:id`,{...fields,projectId,id},transaction);}
  async audit(projectId:number,kind:string,id:string,action:string,actorId:number,before:unknown,after:unknown,transaction:Transaction,operationId:string|null=null){this.actor(actorId);await this.execute('INSERT INTO io_audit_events(id,project_id,entity_kind,entity_id,action,actor_id,before_json,after_json,operation_id,created_at) VALUES(:auditId,:projectId,:kind,:id,:action,:actorId,:before,:after,:operationId,:stamp)',{auditId:randomUUID(),projectId,kind,id,action,actorId,before:before==null?null:JSON.stringify(before),after:after==null?null:JSON.stringify(after),operationId,stamp:ioStamp()},transaction);}
  async page<T extends object>(sql:string,where:string,projectId:number,input:IoListInput,transaction:Transaction,extra:Record<string,unknown>={}){const values={projectId,...input,q:ioLike(input.q),...extra},[total]=await this.select<{total:number}>(`SELECT COUNT(*) total FROM (${sql} WHERE ${where})`,values,transaction),items=await this.select<T>(`${sql} WHERE ${where} ORDER BY name,id LIMIT :limit OFFSET :offset`,values,transaction);return{items,total:total.total,limit:input.limit,offset:input.offset};}
  async handle<T>(action:()=>Promise<T>):Promise<T>{try{return await action();}catch(error){if(error instanceof UniqueConstraintError)throw new ApiError(409,'IO_DUPLICATE','Имя, слот, канал, сигнал или адрес уже заняты в этой области');throw error;}}
}
