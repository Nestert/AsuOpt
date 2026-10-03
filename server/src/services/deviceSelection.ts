import type { DeviceListOptions } from './ProjectDeviceReader';
/** One predicate for tables and exports; values never become SQL identifiers. */
export function deviceSelection(projectId:number,options:Partial<DeviceListOptions>) {
  const conditions=['r.project_id=:projectId'],replacements:Record<string,unknown>={projectId};
  if(options.q){replacements.q=`%${options.q.replace(/[!%_]/g,char=>`!${char}`)}%`;const fields=['posDesignation','deviceType','description','systemCode','parentSystem','equipmentCode','lineNumber','cabinetName'];conditions.push(`(${fields.map(field=>`r.${field} LIKE :q ESCAPE '!'`).join(' OR ')})`);}
  for(const field of ['deviceType','dataCategory','systemCode'] as const)if(options[field]!==undefined){conditions.push(`r.${field}=:${field}`);replacements[field]=options[field];}
  if(options.parentDeviceReferenceId!==undefined){conditions.push('r.parentDeviceReferenceId=:parentDeviceReferenceId');replacements.parentDeviceReferenceId=options.parentDeviceReferenceId;}
  if(options.noSystem)conditions.push("(r.systemCode IS NULL OR TRIM(r.systemCode)='')");
  return{where:conditions.join(' AND '),replacements};
}
