import type { DeviceListOptions } from './ProjectDeviceReader';
import { deviceFacetSchema, engineeringConditionsSchema } from '../contracts/deviceFilters';
export const facetExpressions = {
  cabinet: "NULLIF(TRIM(r.cabinetName),'')", line: "NULLIF(TRIM(r.lineNumber),'')",
  area: "CASE r.dataCategory WHEN 'kip' THEN NULLIF(TRIM((SELECT unitArea FROM kips WHERE deviceReferenceId=r.id)),'') WHEN 'zra' THEN NULLIF(TRIM((SELECT unitArea FROM zras WHERE deviceReferenceId=r.id)),'') ELSE NULL END",
  plc: "COALESCE(CASE r.dataCategory WHEN 'kip' THEN NULLIF(TRIM((SELECT plc FROM kips WHERE deviceReferenceId=r.id)),'') WHEN 'zra' THEN NULLIF(TRIM((SELECT plc FROM zras WHERE deviceReferenceId=r.id)),'') END,NULLIF(TRIM(r.plcType),''))",
};
/** One predicate for tables and exports; values never become SQL identifiers. */
export function deviceSelection(projectId:number,options:Partial<DeviceListOptions>) {
  const conditions=['r.project_id=:projectId'],replacements:Record<string,unknown>={projectId};
  if(options.q){replacements.q=`%${options.q.replace(/[!%_]/g,char=>`!${char}`)}%`;const fields=['posDesignation','deviceType','description','systemCode','parentSystem','equipmentCode','lineNumber','cabinetName'];conditions.push(`(${fields.map(field=>`r.${field} LIKE :q ESCAPE '!'`).join(' OR ')})`);}
  for(const field of ['deviceType','dataCategory','systemCode'] as const)if(options[field]!==undefined){conditions.push(`r.${field}=:${field}`);replacements[field]=options[field];}
  if(options.parentDeviceReferenceId!==undefined){conditions.push('r.parentDeviceReferenceId=:parentDeviceReferenceId');replacements.parentDeviceReferenceId=options.parentDeviceReferenceId;}
  if(options.noSystem)conditions.push("(r.systemCode IS NULL OR TRIM(r.systemCode)='')");
  for (const [index, condition] of engineeringConditionsSchema.parse(options.conditions ?? []).entries()) {
    const [scope, field] = condition.field.split('.');
    const alias = scope === 'device' ? 'r' : `p${index}`;
    const column = `${alias}.${field}`;
    let predicate: string;
    if (condition.operator === 'empty') predicate = `(${column} IS NULL OR TRIM(${column})='')`;
    else {
      replacements[`condition${index}`] = condition.operator === 'contains'
        ? `%${condition.value.replace(/[!%_]/g, char => `!${char}`)}%` : condition.value;
      predicate = condition.operator === 'contains' ? `${column} LIKE :condition${index} ESCAPE '!'` : `${column}=:condition${index}`;
    }
    if (scope === 'device') conditions.push(predicate);
    else {
      const table = scope === 'kip' ? 'kips' : 'zras';
      const category = `r.dataCategory='${scope}'`;
      const exists = `EXISTS(SELECT 1 FROM ${table} ${alias} WHERE ${alias}.deviceReferenceId=r.id AND ${predicate})`;
      // A missing parameter record counts as empty only for its own category.
      conditions.push(`(${category} AND ${condition.operator === 'empty'
        ? `(NOT EXISTS(SELECT 1 FROM ${table} ${alias} WHERE ${alias}.deviceReferenceId=r.id) OR ${exists})` : exists})`);
    }
  }
  if (options.hasSignals !== undefined) conditions.push(`${options.hasSignals ? '' : 'NOT '}EXISTS(SELECT 1 FROM device_signals a WHERE a.deviceReferenceId=r.id AND a.project_id=r.project_id AND a.count>0)`);
  if (options.hasDocuments !== undefined) conditions.push(`${options.hasDocuments ? '' : 'NOT '}EXISTS(SELECT 1 FROM device_document_links l WHERE l.device_id=r.id AND l.project_id=r.project_id)`);
  if (options.facet) {
    const facet = deviceFacetSchema.parse(options.facet), expression = facetExpressions[facet.field];
    if (facet.value === null) conditions.push(`(${expression}) IS NULL`);
    else { conditions.push(`(${expression})=:facetValue`); replacements.facetValue = facet.value; }
  }
  return{where:conditions.join(' AND '),replacements};
}
