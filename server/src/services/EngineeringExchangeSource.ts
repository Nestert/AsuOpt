import { QueryTypes, type Sequelize, type Transaction } from 'sequelize';
import type { ExchangeAssignment, ExchangeController } from '../contracts/engineeringExchange';

export async function readExchangeIo(database: Sequelize, projectId: number, transaction: Transaction) {
  const query = <T extends object>(sql: string) => database.query<T>(sql, {
    type: QueryTypes.SELECT, replacements: { projectId }, transaction,
  });
  const controllers = await query<ExchangeController>(`
    SELECT c.id,c.name,c.model,b.name AS cabinet
    FROM io_controllers c JOIN io_cabinets b ON b.project_id=c.project_id AND b.id=c.cabinet_id
    WHERE c.project_id=:projectId ORDER BY b.name,c.name,c.id`);
  const assignments = await query<ExchangeAssignment>(`
    SELECT a.controller_id AS controllerId,i.id AS instanceId,i.device_id AS deviceId,d.posDesignation AS designation,
      coalesce(i.name,s.name) AS signalName,i.io_type AS type,a.address,i.review
    FROM io_assignments a
    JOIN signal_instances i ON i.project_id=a.project_id AND i.id=a.instance_id
    JOIN device_references d ON d.project_id=a.project_id AND d.id=i.device_id
    JOIN signals s ON s.id=i.signal_id
    WHERE a.project_id=:projectId AND i.nature='physical'
    ORDER BY a.controller_id,d.posDesignation,i.id`);
  const [{ count }] = await query<{ count: number }>(`
    SELECT count(*) AS count FROM signal_instances i
    WHERE i.project_id=:projectId AND i.nature='physical'
      AND NOT EXISTS (SELECT 1 FROM io_assignments a WHERE a.project_id=i.project_id AND a.instance_id=i.id)`);
  return { controllers, assignments, projectUnassigned: count };
}
export type EngineeringExchangeIo = Awaited<ReturnType<typeof readExchangeIo>>;
