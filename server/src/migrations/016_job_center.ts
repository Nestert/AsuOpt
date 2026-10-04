import { VersionedMigration } from './types';
import { extendSqliteTable } from './sqliteTable';
export const jobCenter:VersionedMigration={
  version:16,name:'job-center',revision:'job-center-v1',
  async up(context){
    const {database,transaction}=context;
    await extendSqliteTable(context,'background_jobs',[
      'created_by INTEGER',
      'parent_job_id TEXT REFERENCES background_jobs(id) ON DELETE SET NULL',
    ],false,definition=>/^state\s/i.test(definition)?"state TEXT NOT NULL CHECK(state IN ('queued','running','cancel_requested','completed','failed','cancelled')) DEFAULT 'queued'":definition);
    await database.query('CREATE UNIQUE INDEX idx_background_jobs_id_project ON background_jobs(project_id,id)',{transaction});
    await database.query('CREATE UNIQUE INDEX idx_background_jobs_retry_parent ON background_jobs(parent_job_id) WHERE parent_job_id IS NOT NULL',{transaction});
    await database.query(`CREATE TABLE job_notifications(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      job_id TEXT NOT NULL,user_id INTEGER NOT NULL,created_at TEXT NOT NULL,read_at TEXT,
      FOREIGN KEY(project_id,job_id) REFERENCES background_jobs(project_id,id) ON DELETE CASCADE,
      UNIQUE(job_id,user_id)
    )`,{transaction});
    await database.query('CREATE INDEX idx_job_notifications_user_project ON job_notifications(user_id,project_id,read_at,id)',{transaction});
    // Earlier jobs contain no verified requester; leave created_by NULL.
  },
};
