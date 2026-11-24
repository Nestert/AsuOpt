import { z } from 'zod';
import type { JobState } from './jobs';

const instant = z.iso.datetime({ offset: true });
const checksum = z.string().regex(/^[a-f0-9]{64}$/);
const files = z.number().int().nonnegative();

const snapshotSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('verified'), id: checksum, createdAt: instant, checkedAt: instant, files }).strict(),
  z.object({ status: z.literal('failed'), checkedAt: instant, code: z.literal('BACKUP_VERIFICATION_FAILED') }).strict(),
]);
const restoreSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('verified'), snapshotId: checksum, restoredAt: instant, checkedAt: instant, files }).strict(),
  z.object({ status: z.literal('failed'), checkedAt: instant, code: z.literal('RESTORE_VERIFICATION_FAILED') }).strict(),
]);

export const backupEvidenceSchema = z.object({
  kind: z.literal('asuopt-backup-status'), formatVersion: z.literal(1), generatedAt: instant,
  snapshot: snapshotSchema, restore: restoreSchema.nullable(),
}).strict();

type ReportedFailure = { status: 'failed'; checkedAt: string };
export type OperationsBackup = {
  backupMaxAgeHours: number;
  restoreMaxAgeHours: number;
} & ({ status: 'unconfigured' | 'missing' | 'unreadable' } | {
  status: 'available';
  generatedAt: string;
  snapshot: ReportedFailure | { status: 'fresh' | 'stale'; createdAt: string; checkedAt: string; files: number };
  restore: ReportedFailure | { status: 'unknown' } | {
    status: 'fresh' | 'stale'; restoredAt: string; checkedAt: string; files: number; matchesLatest: boolean | null;
  };
});

export type OperationsStatus = {
  checkedAt: string;
  readiness: { status: 'ready' | 'not_ready' | 'unavailable'; checkedAt: string | null;
    checks: Array<{ name: string; code: string; ready: boolean }> };
  jobs: { status: 'available'; counts: Record<JobState, number> } | { status: 'unavailable' };
  backup: OperationsBackup;
};
