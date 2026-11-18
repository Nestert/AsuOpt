import fs from 'fs/promises';
import path from 'path';
import { spawn } from 'child_process';
import { QueryTypes, Sequelize, Transaction } from 'sequelize';
import { canonicalSchemaCheck, ReadinessCheck } from './CanonicalSchema';
import { exportPdfRenderer } from './ExportPdfRenderer';
import { storedFile, fileHash } from '../storage/files';
import { backgroundQueue } from './BackgroundQueue';
export interface ReadinessReport {status:'ready'|'not_ready';checkedAt:string;checks:ReadinessCheck[]}
interface Options {accepting?:()=>boolean;dependencies?:()=>Promise<ReadinessCheck[]>;queue?:()=>boolean;cacheMs?:number;dependencyCacheMs?:number}
export async function runtimeDependencies():Promise<ReadinessCheck[]>{
  const checks:ReadinessCheck[]=[{name:'node',ready:Number(process.versions.node.split('.')[0])===24,code:Number(process.versions.node.split('.')[0])===24?'OK':'NODE_24_REQUIRED',details:{version:process.versions.node}}];
  try{
    const output=await new Promise<string>((resolve,reject)=>{
      const child=spawn(process.env.PYTHON_EXECUTABLE||'python3',[path.join(__dirname,'../workers/extract_pdf_text.py'),'--check'],{timeout:15000});let stdout='';
      child.stdout.on('data',(data:Buffer)=>{stdout+=data.toString();if(stdout.length>8192){child.kill();reject(new Error('Oversized worker response'));}});child.stderr.resume();child.once('error',reject);child.once('close',code=>code===0?resolve(stdout):reject(new Error('Worker not available')));
    });
    const result=JSON.parse(output) as {available?:boolean;python?:number[];pymupdf?:string;worker?:number};
    if(result.available!==true||result.worker!==1||!Array.isArray(result.python)||typeof result.pymupdf!=='string')throw new Error('Invalid worker response');
    checks.push({name:'pdf_worker',ready:true,code:'OK',details:{python:result.python.join('.'),pymupdf:result.pymupdf}});
  }catch{checks.push({name:'pdf_worker',ready:false,code:'PDF_WORKER_UNAVAILABLE'});}
  try{await exportPdfRenderer.probe();checks.push({name:'pdf_export',ready:true,code:'OK'});}catch{checks.push({name:'pdf_export',ready:false,code:'PDF_EXPORT_UNAVAILABLE'});}
  return checks;
}
/** Probes never run migrations, enqueue jobs or change engineering data. Heavy
 * dependency checks share a flight and a cache; PDF uses the export serializer. */
export class ServerReadiness {
  private pending?:Promise<ReadinessReport>;private report?:ReadinessReport;private checked=0;
  private documentFiles?:ReadinessCheck;private documentChecked=0;
  private dependencies?:ReadinessCheck[];private dependencyChecked=0;
  constructor(private readonly database:Sequelize,private readonly storageRoot:string,private readonly options:Options={}){}
  check():Promise<ReadinessReport>{
    if(this.options.accepting&&!this.options.accepting())return Promise.resolve({status:'not_ready',checkedAt:new Date().toISOString(),checks:[{name:'server',ready:false,code:'SERVER_NOT_ACCEPTING'}]});
    if(this.pending)return this.pending;if(this.report&&Date.now()-this.checked<(this.options.cacheMs??5000))return Promise.resolve(this.report);
    this.pending=this.inspect().then(result=>{this.report=result;this.checked=Date.now();return result;}).finally(()=>{this.pending=undefined;});return this.pending;
  }
  private async storage():Promise<ReadinessCheck>{
    let directory:string|undefined;
    try{if(!(await fs.stat(this.storageRoot)).isDirectory())throw new Error('Not a directory');directory=await fs.mkdtemp(path.join(this.storageRoot,'.readiness-'));const file=await fs.open(path.join(directory,'probe'),'wx');try{await file.writeFile('ready');await file.sync();}finally{await file.close();}return{name:'storage',ready:true,code:'OK'};}
    catch{return{name:'storage',ready:false,code:'STORAGE_NOT_WRITABLE'};}
    finally{if(directory)await fs.rm(directory,{recursive:true,force:true});}
  }
  private async documents():Promise<ReadinessCheck>{
    if(this.documentFiles&&Date.now()-this.documentChecked<(this.options.dependencyCacheMs??30000))return this.documentFiles;
    try{const versions=await this.database.query<{storage_path:string;file_size:number|null;sha256:string|null}>('SELECT storage_path,file_size,sha256 FROM document_versions UNION ALL SELECT storage_path,file_size,sha256 FROM project_revision_files',{type:QueryTypes.SELECT});for(const version of versions){const file=await storedFile(this.storageRoot,version.storage_path),stats=await fs.stat(file);if(version.file_size!==null&&stats.size!==version.file_size)throw new Error('File size mismatch');if(version.sha256!==null&&await fileHash(file)!==version.sha256)throw new Error('File checksum mismatch');}this.documentFiles={name:'document_files',ready:true,code:'OK',details:{versions:versions.length}};}
    catch{this.documentFiles={name:'document_files',ready:false,code:'DOCUMENT_FILES_UNAVAILABLE'};}this.documentChecked=Date.now();return this.documentFiles;
  }
  private async inspect():Promise<ReadinessReport>{
    const checks:ReadinessCheck[]=[await canonicalSchemaCheck(this.database)];
    if(checks[0].ready){let transaction:Transaction|undefined;try{transaction=await this.database.transaction({type:Transaction.TYPES.IMMEDIATE});await this.database.query('UPDATE maintenance_operations SET id=id WHERE 0',{transaction});checks.push({name:'database_write',ready:true,code:'OK'});}catch{checks.push({name:'database_write',ready:false,code:'DATABASE_NOT_WRITABLE'});}finally{await transaction?.rollback();}}
    checks.push(await this.storage());
    if(checks[0].ready)checks.push(await this.documents());
    const queue=backgroundQueue(this.database).status,running=this.options.queue?this.options.queue():queue.running&&queue.handlers.includes('document_comparison')&&queue.handlers.includes('device_import')&&!queue.failure;
    checks.push({name:'background',ready:running,code:running?'OK':'PROCESSOR_NOT_RUNNING'});
    if(!this.dependencies||Date.now()-this.dependencyChecked>=(this.options.dependencyCacheMs??30000)){this.dependencies=await(this.options.dependencies??runtimeDependencies)();this.dependencyChecked=Date.now();}
    checks.push(...this.dependencies);return{status:checks.every(check=>check.ready)?'ready':'not_ready',checkedAt:new Date().toISOString(),checks};
  }
}
