import { VersionedMigration } from './types';
export const maintenanceOperations:VersionedMigration={version:12,name:'maintenance-operations',revision:'maintenance-operations-v1',async up({database,transaction}){
  // Retain receipts after project deletion; project_id deliberately has no FK.
  await database.query(`CREATE TABLE maintenance_operations(
    id TEXT PRIMARY KEY,action TEXT NOT NULL CHECK(action IN ('project_devices','project_assignments','project_delete','unused_signals')),
    project_id INTEGER,actor_id INTEGER NOT NULL,fingerprint TEXT NOT NULL,result TEXT NOT NULL,created_at TEXT NOT NULL
  )`,{transaction});
}};
