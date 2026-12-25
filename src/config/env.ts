import { randomBytes } from 'node:crypto';
import { z } from 'zod';

const blank = (value: unknown) => (value === '' ? undefined : value);
const optionalString = z.preprocess(blank, z.string().optional());
const count = (fallback: number) =>
  z.preprocess(blank, z.coerce.number().int().positive().default(fallback));

const schema = z.object({
  NODE_ENV: optionalString,
  VERCEL: optionalString,
  VERCEL_ENV: optionalString,
  PORT: count(4000),
  DATABASE_URL: optionalString,
  LOCAL_DATABASE: z.preprocess(blank, z.enum(['file', 'memory']).default('file')),
  JWT_SECRET: optionalString,
  PROXY_SECRET: optionalString,
  STAFF_EMAIL: z.preprocess(blank, z.email().optional()),
  STAFF_PASSWORD: z.preprocess(blank, z.string().min(10).optional()),
  STAFF_NAME: optionalString,
  RATE_BOOKINGS_PER_HOUR: count(60),
  RATE_BOOKINGS_PER_DAY: count(150),
  RATE_MANAGE_PER_15_MIN: count(40),
  RATE_FORMS_PER_HOUR: count(30),
  RATE_LOGIN_PER_15_MIN: count(10),
});

export type Env = Omit<z.output<typeof schema>, 'JWT_SECRET' | 'PROXY_SECRET'> & {
  JWT_SECRET: string;
  PROXY_SECRET: string;
  isProduction: boolean;
  onVercel: boolean;
};

const MIN_SECRET = 32;

function devSecret(key: string, warn: (message: string) => void): string {
  warn(`${key} is not set; using a random value for this process only.`);
  return randomBytes(32).toString('base64url');
}

/** Error messages name the variable but never echo its value. */
export function loadEnv(
  source: Record<string, string | undefined>,
  warn: (message: string) => void = console.warn,
): Env {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const names = [...new Set(parsed.error.issues.map((issue) => issue.path.join('.')))];
    throw new Error(`Invalid environment variables: ${names.join(', ')}`);
  }
  const values = parsed.data;
  const onVercel = values.VERCEL === '1';
  const isProduction =
    values.NODE_ENV === 'production' || (onVercel && values.VERCEL_ENV !== 'development');

  if (isProduction) {
    const missing = [
      ...(values.DATABASE_URL ? [] : ['DATABASE_URL']),
      ...(['JWT_SECRET', 'PROXY_SECRET'] as const).filter(
        (key) => (values[key]?.length ?? 0) < MIN_SECRET,
      ),
    ];
    if (missing.length > 0) {
      throw new Error(
        `Missing or too short production variables: ${missing.join(', ')} (secrets need ${MIN_SECRET}+ characters)`,
      );
    }
  }
  return {
    ...values,
    JWT_SECRET: values.JWT_SECRET ?? devSecret('JWT_SECRET', warn),
    PROXY_SECRET: values.PROXY_SECRET ?? devSecret('PROXY_SECRET', warn),
    isProduction,
    onVercel,
  };
}
