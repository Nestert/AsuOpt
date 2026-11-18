import { createRevisionSchema } from '../../../../server/src/contracts/revisions';
import type { CreateRevisionInput } from './api';

export const revisionDraftKey = (project: number, user: number) => `asuopt:revision-request:${user}:${project}`;

export function readRevisionDraft(key: string): CreateRevisionInput | undefined {
  try {
    const stored = sessionStorage.getItem(key);
    if (stored === null) return undefined;
    const result = createRevisionSchema.safeParse(JSON.parse(stored));
    return result.success ? result.data : undefined;
  } catch { return undefined; }
}

export function saveRevisionDraft(key: string, body: CreateRevisionInput) {
  const request = createRevisionSchema.parse(body);
  sessionStorage.setItem(key, JSON.stringify(request));
}

export function removeRevisionDraft(key: string) {
  try { sessionStorage.removeItem(key); } catch { /* a server receipt still confirms the saved release */ }
}
