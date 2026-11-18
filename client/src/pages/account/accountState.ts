import { useEffect, useRef } from 'react';
import type { IoGuard } from '../ioPlacement/useIoGuard';
import { workspaceError, type WorkspaceError } from '../../workspace/api';

const date = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short' });
export const accountDate = (value: string | null) => value && Number.isFinite(Date.parse(value)) ? date.format(new Date(value)) : '—';
export const roleNames = { admin: 'Администратор', user: 'Пользователь' } as const;

export function useAccountRequest(guard: Pick<IoGuard, 'begin' | 'end'>) {
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);
  return async <T>(action: (signal: AbortSignal) => Promise<T>, success: (result: T) => void, failure: (error: WorkspaceError) => void) => {
    if (running.current) return;
    const next = new AbortController();
    running.current = next;
    guard.begin();
    try {
      const result = await action(next.signal);
      if (!next.signal.aborted) { guard.end(); success(result); }
    } catch (error) {
      if (!next.signal.aborted) { guard.end(); failure(workspaceError(error)); }
    } finally {
      if (running.current === next) running.current = null;
    }
  };
}

export function fieldIssues(items: ReadonlyArray<{ path: PropertyKey[]; message: string }>): WorkspaceError {
  const fieldErrors: Record<string, string[]> = {};
  for (const { path, message } of items) (fieldErrors[path.join('.') || '_root'] ??= []).push(message);
  return { message: 'Проверьте поля формы', fieldErrors };
}
