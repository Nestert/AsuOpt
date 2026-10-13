import { Sequelize } from 'sequelize';
import { wiringHistorySchema, type WiringHistoryEvent, type WiringHistoryInput, type WiringHistoryPage } from '../contracts/wiring';
import { WiringDatabase, wiringTables } from './WiringDatabase';
import { ioLike } from './IoPlacementDatabase';

/** Historical JSON is evidence, including payloads produced by older versions. */
export class WiringHistory {
  readonly db: WiringDatabase;
  constructor(database: Sequelize) { this.db = new WiringDatabase(database); }
  async list(projectId: number, input: WiringHistoryInput): Promise<WiringHistoryPage> {
    input = wiringHistorySchema.parse(input);
    return this.db.read(projectId, async transaction => {
      const values = { projectId, ...input, q: ioLike(input.q) };
      const where = "a.project_id=:projectId AND (a.action LIKE :q ESCAPE '!' OR a.entity_kind LIKE :q ESCAPE '!' OR a.entity_id LIKE :q ESCAPE '!' OR a.before_json LIKE :q ESCAPE '!' OR a.after_json LIKE :q ESCAPE '!')" +
        (input.entityKind ? ' AND a.entity_kind=:entityKind' : '') + (input.entityId ? ' AND a.entity_id=:entityId' : '');
      const [count] = await this.db.select<{ total: number }>('SELECT COUNT(*) total FROM wire_audit_events a WHERE ' + where, values, transaction);
      const present = 'CASE a.entity_kind ' + Object.entries(wiringTables).map(([kind, table]) => `WHEN '${kind}' THEN EXISTS(SELECT 1 FROM ${table} e WHERE e.project_id=a.project_id AND e.id=a.entity_id)`).join(' ') + ' ELSE 0 END';
      const rows = await this.db.select<Omit<WiringHistoryEvent, 'before' | 'after' | 'labelAtEvent' | 'entityPresent'> & { beforeJson: string | null; afterJson: string | null; entityPresent: number }>(
        'SELECT a.id,a.project_id projectId,a.entity_kind entityKind,a.entity_id entityId,a.action,a.actor_id actorId,a.operation_id operationId,a.created_at createdAt,a.before_json beforeJson,a.after_json afterJson,' + present + ' entityPresent FROM wire_audit_events a WHERE ' + where + ' ORDER BY a.created_at DESC,a.id DESC LIMIT :limit OFFSET :offset', values, transaction);
      const label = (value: unknown): string | null => value !== null && typeof value === 'object' && 'label' in value && typeof value.label === 'string' ? value.label : null;
      return { items: rows.map(({ beforeJson, afterJson, entityPresent, ...row }) => {
        const before: unknown = beforeJson === null ? null : JSON.parse(beforeJson), after: unknown = afterJson === null ? null : JSON.parse(afterJson);
        return { ...row, before, after, labelAtEvent: label(after) ?? label(before), entityPresent: Boolean(entityPresent) };
      }), total: count.total, limit: input.limit, offset: input.offset };
    });
  }
}
