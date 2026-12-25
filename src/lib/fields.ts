import { z } from 'zod';
import { normalisePhone } from './phone.js';
import { isValidDate, isValidTime } from './time.js';

/** Reusable zod fields. Every string is trimmed; NUL is rejected because Postgres cannot store it. */
const clean = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((value) => !value.includes('\u0000'));

const blankToUndefined = (value: unknown) =>
  value === null || (typeof value === 'string' && value.trim() === '') ? undefined : value;

export const text = (max: number) => clean(max).pipe(z.string().min(1));
export const optional = <T extends z.ZodType>(schema: T) => z.preprocess(blankToUndefined, schema.optional());
/** For partial updates: absent leaves the value alone, null or blank empties it. */
export const clearable = <T extends z.ZodType>(schema: T) =>
  z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
    schema.nullable().optional(),
  );
/** Names travel on in messages to patients, so nothing that forms a link or a new line. */
const UNSAFE_IN_NAME = /[\p{Cc}\u2028\u2029:<>@]|\/\//u;
export const name = text(80).refine((value) => !UNSAFE_IN_NAME.test(value));
export const email = clean(120).pipe(z.email()).transform((value) => value.toLowerCase());
export const phone = clean(40).transform((value, ctx) => {
  const normalised = normalisePhone(value);
  if (normalised) return normalised;
  ctx.addIssue({ code: 'custom' });
  return z.NEVER;
});
export const date = z.string().refine(isValidDate);
export const time = z.string().refine(isValidTime);
export const consent = z.literal(true);
/** Honeypot: humans never see it, so any content means the request is refused. */
export const honeypot = z.string().max(0).optional();
export const integer = (min: number, max: number) => z.number().int().min(min).max(max);
export const queryInteger = (min: number, max: number, fallback: number) =>
  z.coerce.number().int().min(min).max(max).default(fallback);
