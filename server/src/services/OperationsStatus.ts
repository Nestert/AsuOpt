import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { QueryTypes, type Sequelize } from 'sequelize';
import { jobStates, type JobState } from '../contracts/jobs';
import { backupEvidenceSchema, type OperationsBackup, type OperationsStatus as StatusDto } from '../contracts/operations';
import type { ServerReadiness } from './ServerReadiness';

type Readiness = Pick<ServerReadiness, 'check'>;
export type OperationsOptions = {
  reportPath?: string;
  backupMaxAgeHours: number;
  restoreMaxAgeHours: number;
  now?: () => Date;
};
const hourly = 60 * 60 * 1000;

export function operationsOptions(env = process.env): OperationsOptions {
  const threshold = (value: string | undefined, fallback: number) => {
    const hours = Number(value);
    return Number.isFinite(hours) && hours > 0 ? hours : fallback;
  };
  return {
    reportPath: env.ASUOPT_BACKUP_STATUS_PATH,
    backupMaxAgeHours: threshold(env.ASUOPT_BACKUP_MAX_AGE_HOURS, 24),
    restoreMaxAgeHours: threshold(env.ASUOPT_RESTORE_MAX_AGE_HOURS, 30 * 24),
  };
}

export class OperationsStatus {
  constructor(private readonly database: Sequelize, private readonly readiness: Readiness, private readonly options: OperationsOptions) {}

  private async probe(): Promise<StatusDto['readiness']> {
    try {
      const report = await this.readiness.check();
      return { status: report.status, checkedAt: report.checkedAt,
        checks: report.checks.map(({ name, code, ready }) => ({ name, code, ready })) };
    } catch {
      return { status: 'unavailable', checkedAt: null, checks: [] };
    }
  }

  private async jobs(): Promise<StatusDto['jobs']> {
    try {
      const rows = await this.database.query<{ state: JobState; total: number }>(
        'SELECT state,count(*) AS total FROM background_jobs GROUP BY state', { type: QueryTypes.SELECT });
      const counts = Object.fromEntries(jobStates.map(state => [state, 0])) as Record<JobState, number>;
      for (const { state, total } of rows) {
        if (Object.prototype.hasOwnProperty.call(counts, state)) counts[state] = total;
      }
      return { status: 'available', counts };
    } catch {
      return { status: 'unavailable' };
    }
  }

  private async backup(now: Date): Promise<OperationsBackup> {
    const { reportPath, backupMaxAgeHours, restoreMaxAgeHours } = this.options;
    const ages = { backupMaxAgeHours, restoreMaxAgeHours };
    if (!reportPath) return { ...ages, status: 'unconfigured' };
    if (!path.isAbsolute(reportPath)) return { ...ages, status: 'unreadable' };
    try {
      const file = await fs.open(reportPath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      const raw = await (async () => {
        try {
          const size = 16 * 1024;
          const stat = await file.stat();
          if (!stat.isFile() || stat.size > size) throw new Error('Unexpected backup evidence file');
          const bytes = Buffer.alloc(size + 1);
          const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
          if (bytesRead !== stat.size) throw new Error('Backup evidence changed during read');
          return bytes.toString('utf8', 0, bytesRead);
        } finally { await file.close(); }
      })();
      const { generatedAt, snapshot, restore } = backupEvidenceSchema.parse(JSON.parse(raw));
      const isCurrent = (time: string, threshold: number): 'fresh' | 'stale' =>
        now.getTime() - new Date(time).getTime() <= hourly * threshold ? 'fresh' : 'stale';
      const times = [generatedAt, snapshot.checkedAt, restore?.checkedAt,
        snapshot.status === 'verified' ? snapshot.createdAt : undefined, restore?.status === 'verified' ? restore.restoredAt : undefined];
      if (times.some(time => time !== undefined && new Date(time).getTime() > now.getTime() + 60_000)) {
        return { ...ages, status: 'unreadable' };
      }
      return { ...ages, status: 'available', generatedAt,
        snapshot: snapshot.status === 'verified' ? {
          status: isCurrent(snapshot.createdAt, backupMaxAgeHours), checkedAt: snapshot.checkedAt,
          createdAt: snapshot.createdAt, files: snapshot.files,
        } : { status: 'failed', checkedAt: snapshot.checkedAt },
        restore: !restore ? { status: 'unknown' } : restore.status === 'verified' ? {
          status: isCurrent(restore.restoredAt, restoreMaxAgeHours), restoredAt: restore.restoredAt,
          checkedAt: restore.checkedAt, files: restore.files,
          matchesLatest: snapshot.status === 'verified' ? restore.snapshotId === snapshot.id : null,
        } : { status: 'failed', checkedAt: restore.checkedAt },
      };
    } catch (error) {
      const missing = typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
      return { ...ages, status: missing ? 'missing' : 'unreadable' };
    }
  }

  async read(): Promise<StatusDto> {
    const now = this.options.now?.() ?? new Date();
    const [readiness, jobs, backup] = await Promise.all([this.probe(), this.jobs(), this.backup(now)]);
    return { checkedAt: now.toISOString(), readiness, jobs, backup };
  }
}
