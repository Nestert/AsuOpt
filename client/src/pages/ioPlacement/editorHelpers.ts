import type { FormInstance } from 'antd';
import { workspaceError } from '../../workspace/api';
export const nullableText = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null;
export const nullableNote = (value: unknown): string | null => typeof value === 'string' && value !== '' ? value : null;
export const ioPage = (value: string | null): number => { const number = Number(value ?? 1); return Number.isSafeInteger(number) && number > 0 && number <= 1000000 ? number : 1; };
export function schemaErrors(form: FormInstance, error: { issues: ReadonlyArray<{ path: readonly PropertyKey[]; message: string }> }, roots: Record<string, string> = {}) { form.setFields(error.issues.map(issue => ({ name: issue.path.filter(part => typeof part !== 'symbol').map((part, index) => index === 0 ? roots[String(part)] ?? part : part) as (string | number)[], errors: [issue.message] }))); }
export function serverFormErrors(form: FormInstance, error: unknown, roots: Record<string, string> = {}) {
  const details = workspaceError(error);
  if (details.fieldErrors) form.setFields(Object.entries(details.fieldErrors).map(([key, errors]) => ({ name: key.replace(/^(changes|content)\./, '').split('.').map((part, index) => index === 0 ? roots[part] ?? part : /^\d+$/.test(part) ? Number(part) : part), errors })));
  return details.message;
}
