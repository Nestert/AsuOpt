import { z } from 'zod';
import { ApiError } from '../errors/ApiError';

export function validated<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of result.error.issues) (fieldErrors[issue.path.join('.') || '_root'] ??= []).push(issue.message);
  throw new ApiError(400, 'VALIDATION_ERROR', 'Проверьте параметры запроса', undefined, fieldErrors);
}
