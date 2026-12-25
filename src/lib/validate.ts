import type { Context } from 'hono';
import type { z } from 'zod';
import { AppError, type FieldCode, type Fields } from './errors.js';

function valueAt(input: unknown, path: readonly PropertyKey[]): unknown {
  return path.reduce<unknown>(
    (value, key) => (value as Record<PropertyKey, unknown> | null | undefined)?.[key],
    input,
  );
}

function fieldCode(issue: z.core.$ZodIssue, input: unknown): FieldCode {
  const value = valueAt(input, issue.path);
  if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) {
    return 'required';
  }
  if (issue.path[0] === 'consent') return 'required';
  if (issue.code !== 'too_big' && issue.code !== 'too_small') return 'invalid';
  if (issue.origin === 'number' || issue.origin === 'int') return 'out_of_range';
  return issue.code === 'too_big' && issue.origin === 'string' ? 'too_long' : 'out_of_range';
}

export function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const fields = result.error.issues.reduce<Fields>((found, issue) => {
    const key = issue.path.join('.') || 'body';
    return key in found ? found : { ...found, [key]: fieldCode(issue, input) };
  }, {});
  throw new AppError('VALIDATION', { fields });
}

export async function parseBody<T extends z.ZodType>(c: Context, schema: T): Promise<z.output<T>> {
  const isJson = c.req.header('content-type')?.toLowerCase().startsWith('application/json');
  if (!isJson) throw new AppError('VALIDATION', { fields: { body: 'invalid' } });
  const body: unknown = await c.req.json().catch((error: unknown) => {
    if (error instanceof SyntaxError) throw new AppError('VALIDATION', { fields: { body: 'invalid' } });
    throw error;
  });
  return parse(schema, body);
}

export function parseQuery<T extends z.ZodType>(c: Context, schema: T): z.output<T> {
  return parse(schema, c.req.query());
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A malformed id can never match a row; answering here avoids a database type error. */
export function requireUuid(value: string | undefined): string {
  if (!value || !UUID.test(value)) throw new AppError('NOT_FOUND');
  return value;
}
