import { readFile } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';
import { loadEnv } from '../../src/config/env.js';
import { findPgError, violatedConstraint } from '../../src/lib/db-errors.js';
import { errorCode } from '../../src/lib/log.js';
import { networkOf } from '../../src/lib/network.js';
import { normalisePhone } from '../../src/lib/phone.js';
import { createReference } from '../../src/lib/reference.js';
import { hashPassword, safeEqual, verifyPassword } from '../../src/lib/secrets.js';

describe('phone normalisation', () => {
  it.each([
    '9876543210', '+91 98765 43210', '91-9876543210', '098765-43210', '  9876543210 ',
    '(98765) 43210', '98765.43210', '९८७६५४३२१०', '٩٨٧٦٥٤٣٢١٠', '۹۸۷۶۵۴۳۲۱۰', '+९१ ९८७६५ ४३२१०',
  ])('accepts %s', (input) => {
    expect(normalisePhone(input)).toBe('9876543210');
  });

  it.each(['', '12345', '5876543210', '98765432101', '+1 9876543210', 'abcdefghij', "9876543210';--"])(
    'rejects %j',
    (input) => expect(normalisePhone(input)).toBeNull(),
  );

  it('keeps a number that itself starts with 91', () => {
    expect(normalisePhone('9123456789')).toBe('9123456789');
  });
});

describe('rate limit subject', () => {
  it.each([
    ['203.0.113.7', '203.0.113.7'],
    ['::ffff:203.0.113.7', '203.0.113.7'],
    ['2405:201:1:2:aaaa:bbbb:cccc:dddd', '2405:201:1:2::/64'],
    ['2405:0201:0001:0002::1', '2405:201:1:2::/64'],
    ['2405:201::1', '2405:201:0:0::/64'],
    ['::1', '0:0:0:0::/64'],
    ['unknown', 'unknown'],
  ])('counts %s as %s', (ip, expected) => expect(networkOf(ip)).toBe(expected));
});

describe('references and passwords', () => {
  it('uses only unambiguous characters', () => {
    const references = Array.from({ length: 300 }, createReference);
    expect(references.every((value) => /^KK-[2-9A-HJKMNP-Z]{6}$/.test(value))).toBe(true);
  });

  it('salts each password and rejects wrong or malformed input', async () => {
    const [a, b] = await Promise.all([hashPassword('secret-password'), hashPassword('secret-password')]);
    expect(a).not.toBe(b);
    expect(a).toMatch(/^scrypt\$32768\$8\$3\$/);
    expect(await verifyPassword('secret-password', a)).toBe(true);
    expect(await verifyPassword('wrong', a)).toBe(false);
    expect(await verifyPassword('secret-password', 'plain')).toBe(false);
    expect(safeEqual('a', 'a')).toBe(true);
    expect(safeEqual('a', 'ab')).toBe(false);
  });
});

describe('environment', () => {
  const secret = 'x'.repeat(32);
  const production = { NODE_ENV: 'production', DATABASE_URL: 'postgres://db', JWT_SECRET: secret, PROXY_SECRET: secret };

  it('accepts a complete production setup with generous default limits', () => {
    const env = loadEnv(production);
    expect(env).toMatchObject({ isProduction: true, PORT: 4000, RATE_BOOKINGS_PER_HOUR: 60, RATE_BOOKINGS_PER_DAY: 150,
      RATE_MANAGE_PER_15_MIN: 40, RATE_FORMS_PER_HOUR: 30, RATE_LOGIN_PER_15_MIN: 10 });
  });

  it.each(['DATABASE_URL', 'JWT_SECRET', 'PROXY_SECRET'])('fails fast without %s', (key) => {
    expect(() => loadEnv({ ...production, [key]: undefined })).toThrow(key);
  });

  it('rejects short secrets, also on Vercel previews, without echoing them', () => {
    const run = () => loadEnv({ ...production, NODE_ENV: undefined, VERCEL: '1', VERCEL_ENV: 'preview', JWT_SECRET: 'hunter2' });
    expect(run).toThrow('JWT_SECRET');
    expect(run).not.toThrow('hunter2');
    expect(() => loadEnv({ STAFF_PASSWORD: 'short' })).toThrow('STAFF_PASSWORD');
  });

  it('generates different secrets in development and warns', () => {
    const warn = vi.fn();
    const first = loadEnv({ JWT_SECRET: '' }, warn);
    expect(first.JWT_SECRET).not.toBe(loadEnv({}, warn).JWT_SECRET);
    expect(warn).toHaveBeenCalled();
  });
});

describe('database errors and logging', () => {
  it('finds the Postgres code through wrapped errors without using messages', () => {
    const wrapped = new Error('params: 9876543210', { cause: { code: '23505', constraint: 'k' } });
    expect(violatedConstraint(wrapped)).toBe('k');
    expect(violatedConstraint({ code: '23503' })).toBeNull();
    expect(findPgError(undefined)).toBeNull();
    expect(errorCode(wrapped)).toBe('23505');
    expect(errorCode(new TypeError('name: Asha'))).toBe('TypeError');
    expect(errorCode('text')).toBe('UnknownError');
  });
});

describe('Vercel entry detection', () => {
  const direct = /(?:from|require|import)\s*(?:\(\s*)?["']hono["']/;

  it('finds src/index.ts first: src/app.ts is searched earlier and must not match', async () => {
    const read = (file: string) => readFile(new URL(`../../src/${file}`, import.meta.url), 'utf8');
    expect(await read('app.ts')).not.toMatch(direct);
    expect(await read('index.ts')).toMatch(direct);
  });
});
