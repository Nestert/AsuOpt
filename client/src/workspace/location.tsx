import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

type Patch = Record<string, string | number | null | undefined>;
type LocationState = {
  params: URLSearchParams;
  change: (patch: Patch, replace?: boolean, force?: boolean) => void;
};
const UrlContext = createContext<LocationState | null>(null);
const guards = new Map<symbol, { busy: boolean; guardDocument: boolean }>();
function canLeave(next: URLSearchParams, current: string) {
  const previous = new URLSearchParams(current);
  const navigating = ['section', 'project', 'device', 'ref', 'signal', 'ordinal', 'check'].some((k) => previous.get(k) !== next.get(k));
  const closingDoc = ['doc', 'remarks'].some((k) => previous.get(k) !== next.get(k));
  const affected = Array.from(guards.values()).filter((g) => navigating || (closingDoc && g.guardDocument));
  if (affected.some((g) => g.busy)) return false;
  return !affected.length || window.confirm('Есть несохранённые изменения. Перейти без сохранения?');
}
export function useDraft(dirty: boolean, busy = false, guardDocument = false) {
  useEffect(() => {
    if (!dirty && !busy) return;
    const key = Symbol();
    guards.set(key, { busy, guardDocument });
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      guards.delete(key);
      window.removeEventListener('beforeunload', warn);
    };
  }, [dirty, busy, guardDocument]);
}
export function Navigation({ children }: { children: ReactNode }) {
  const [search, setSearch] = useState(window.location.search);
  useEffect(() => {
    const back = () => {
      if (canLeave(new URLSearchParams(window.location.search), search)) setSearch(window.location.search);
      else window.history.pushState(null, '', window.location.pathname + search);
    };
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, [search]);
  const value = useMemo<LocationState>(
    () => ({
      params: new URLSearchParams(search),
      change(patch, replace = false, force = false) {
        const next = new URLSearchParams(window.location.search);
        if ('project' in patch && next.has('project') && String(patch.project) !== next.get('project')) {
          Array.from(next.keys()).forEach((k) => next.delete(k));
        }
        Object.entries(patch).forEach(([key, val]) =>
          val == null || val === '' ? next.delete(key) : next.set(key, String(val)),
        );
        if (next.toString() === new URLSearchParams(window.location.search).toString()) return;
        if (!force && !canLeave(next, search)) return;
        window.history[replace ? 'replaceState' : 'pushState'](
          null,
          '',
          window.location.pathname + (next.toString() ? '?' + next : ''),
        );
        setSearch(window.location.search);
      },
    }),
    [search],
  );
  return <UrlContext.Provider value={value}>{children}</UrlContext.Provider>;
}
export function useUrl() {
  return useContext(UrlContext)!;
}
export function positive(raw: string | null, fallback = 1) {
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
}
export function useCompact(max: number) {
  const query = '(max-width: ' + max + 'px)';
  const [compact, set] = useState(() => window.matchMedia?.(query).matches ?? false);
  useEffect(() => {
    const media = window.matchMedia?.(query);
    if (!media) return;
    const update = () => set(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [query]);
  return compact;
}
