import { createHash, randomUUID } from 'crypto';
import { QueryTypes, Sequelize, Transaction } from 'sequelize';
import { ApiError } from '../errors/ApiError';
import type { AuditActor } from './DeviceAudit';

export const engineeringHash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
/** One transaction for engineering writes, their audit and repeat-safe result. */
export class EngineeringOperations {
  constructor(readonly database: Sequelize) {}
  select<T extends object>(sql: string, values: Record<string, unknown>, transaction: Transaction): Promise<T[]> {
    return this.database.query<T>(sql, { replacements: values, transaction, type: QueryTypes.SELECT });
  }
  execute(sql: string, values: Record<string, unknown>, transaction: Transaction) {
    return this.database.query(sql, { replacements: values, transaction });
  }
  async project(projectId: number, transaction: Transaction, writable = false) {
    const [project] = await this.select<{status:string}>('SELECT status FROM projects WHERE id=:projectId', {projectId}, transaction);
    if (!project) throw new ApiError(404, 'PROJECT_NOT_FOUND', 'Проект не найден');
    if (writable && project.status === 'archived') throw new ApiError(409, 'PROJECT_ARCHIVED', 'Архивный проект доступен только для чтения');
    if (!(await this.select('SELECT version FROM schema_migrations WHERE version=14', {}, transaction)).length) throw new ApiError(503, 'MIGRATION_REQUIRED', 'Требуется офлайн-миграция 014');
  }
  read<T>(projectId:number, action:(transaction:Transaction)=>Promise<T>) {
    return this.database.transaction(async transaction => { await this.project(projectId,transaction); return action(transaction); });
  }
  write<T>(projectId:number, action:(transaction:Transaction)=>Promise<T>) {
    return this.database.transaction({type:Transaction.TYPES.IMMEDIATE}, async transaction => { await this.project(projectId,transaction,true); return action(transaction); });
  }
  repeatSafe<T>(projectId:number,kind:string,input:{requestKey:string},actor:AuditActor,action:(transaction:Transaction,operationId:string)=>Promise<T>):Promise<T> {
    return this.database.transaction({type:Transaction.TYPES.IMMEDIATE},async transaction => {
      await this.project(projectId,transaction);
      const fingerprint=engineeringHash(input), values={projectId,key:input.requestKey};
      const [previous]=await this.select<{kind:string;fingerprint:string;result_json:string}>('SELECT kind,fingerprint,result_json FROM engineering_operation_results WHERE project_id=:projectId AND request_key=:key',values,transaction);
      if(previous) {
        if(previous.kind!==kind||previous.fingerprint!==fingerprint)throw new ApiError(409,'ENGINEERING_REQUEST_KEY_REUSED','Ключ запроса уже использован для другого действия или данных');
        return JSON.parse(previous.result_json) as T;
      }
      await this.project(projectId,transaction,true);
      const result=await action(transaction,randomUUID());
      await this.execute('INSERT INTO engineering_operation_results(project_id,request_key,kind,fingerprint,result_json,created_by,created_at) VALUES(:projectId,:key,:kind,:fingerprint,:result,:actor,:stamp)',{...values,kind,fingerprint,result:JSON.stringify(result),actor:actor.actorId??null,stamp:new Date().toISOString()},transaction);
      return result;
    });
  }
}
