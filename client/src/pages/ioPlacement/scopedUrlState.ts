/** Large selections remain complete; their short URL refers to this tab's scoped snapshot.
 * Account/project namespaces prevent a different login from restoring another scope. */
export interface ScopeSpec { token: string; kind: string; keys: readonly string[] }
const tokenPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
export const exportScopeSpec: ScopeSpec = { token: 'ioExportScope', kind: 'export', keys: ['ioExportMode', 'ioExportFilter', 'ioExportIds'] };
export const proposalScopeSpec: ScopeSpec = { token: 'ioProposalScope', kind: 'proposal', keys: ['ioProposalController', 'ioProposalIds', 'ioProposalPartial'] };
function owner() {
  try { const user: unknown = JSON.parse(localStorage.getItem('user') ?? 'null'); if (user && typeof user === 'object' && 'id' in user && Number.isSafeInteger(user.id) && Number(user.id) > 0) return String(user.id); } catch { /* anonymous test/session */ }
  return 'anonymous';
}
export function scopeRecordKey(project: number, kind: string, token: string) { return `asuopt:io:${owner()}:${project}:${kind}:${token.toLowerCase()}`; }
export function readScopeUrl(raw: URLSearchParams, project: number, spec: ScopeSpec) {
  const url = new URLSearchParams(raw), token = raw.get(spec.token);
  if (token === null) return { url, stored: false, issue: undefined };
  try {
    if (!tokenPattern.test(token) || spec.keys.some(key => raw.has(key))) throw new Error('Conflicting scope');
    const values: unknown = JSON.parse(sessionStorage.getItem(scopeRecordKey(project, spec.kind, token)) ?? 'null');
    if (!values || typeof values !== 'object' || Array.isArray(values) || !Object.keys(values).length || Object.entries(values).some(([key, value]) => !spec.keys.includes(key) || typeof value !== 'string')) throw new Error('Missing scope');
    for (const [key, value] of Object.entries(values)) url.set(key, value as string);
    url.delete(spec.token); return { url, stored: true, issue: undefined };
  } catch { return { url, stored: true, issue: 'Большая область выбора недоступна в этой вкладке. Задайте область заново.' }; }
}
export function scopePatch(raw: URLSearchParams, project: number, spec: ScopeSpec, changes: Record<string, string | undefined>) {
  const restored = readScopeUrl(raw, project, spec); if (restored.issue) throw new Error(restored.issue);
  const next = restored.url;
  for (const [key, value] of Object.entries(changes)) { if (value) next.set(key, value); else next.delete(key); }
  const result: Record<string, string | undefined> = { ...changes, [spec.token]: undefined };
  for (const key of spec.keys) result[key] = next.get(key) ?? undefined;
  if (next.toString().length > 1800 && spec.keys.some(key => next.has(key))) {
    const token = crypto.randomUUID(), values = Object.fromEntries(spec.keys.filter(key => next.has(key)).map(key => [key, next.get(key)!]));
    try { sessionStorage.setItem(scopeRecordKey(project, spec.kind, token), JSON.stringify(values)); }
    catch { throw new Error('Не удалось сохранить большую область выбора в этой вкладке. Выбор не изменён.'); }
    for (const key of spec.keys) result[key] = undefined;
    result[spec.token] = token;
  }
  return result;
}
