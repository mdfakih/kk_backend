import { afterEach, describe, expect, it, vi } from 'vitest';
import { bootstrap } from '../../src/bootstrap.js';
import { rateLimits } from '../../src/db/schema.js';
import { ADMIN } from '../helpers/fixtures.js';
import { booking, createHarness, PROXY_SECRET } from '../helpers/harness.js';
import { useHarness } from '../helpers/setup.js';

const unreachable = 'postgres://user:pass@127.0.0.1:1/none';
const secret = 's'.repeat(32);
const production = { NODE_ENV: 'production', DATABASE_URL: unreachable, JWT_SECRET: secret, PROXY_SECRET: secret };

afterEach(() => vi.restoreAllMocks());

describe('production gateway', () => {
  it('serves only /health without the proxy secret', async () => {
    const { app, connection } = await bootstrap(production);
    const get = (path: string, headers = {}) => app.request(`/api/v1${path}`, { headers });
    expect((await get('/health')).status).toBe(200);
    for (const path of ['/health/db', '/directory', '/staff/me', '/nothing']) {
      const response = await get(path);
      expect(response.status, path).toBe(403);
      expect(await response.json()).toMatchObject({ error: { code: 'FORBIDDEN' } });
    }
    expect((await get('/directory', { 'x-proxy-secret': 'w'.repeat(32) })).status).toBe(403);
    expect((await app.request('/api/v1/health', { method: 'POST' })).status).toBe(403);
    await connection.close();
  });

  it('answers /health with the database down, and /health/db with a logged INTERNAL', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { app, connection } = await bootstrap(production);
    expect((await app.request('/api/v1/health')).status).toBe(200);
    const response = await app.request('/api/v1/health/db', { headers: { 'x-proxy-secret': secret } });
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      success: false, data: null, error: { code: 'INTERNAL', message: expect.any(String) },
    });
    const entry = JSON.parse(log.mock.calls[0]![0] as string);
    expect(entry).toEqual({ level: 'error', requestId: response.headers.get('x-request-id'),
      method: 'GET', route: '/api/v1/health/db', code: expect.any(String) });
    await connection.close();
  });
});

describe('platform behaviour', () => {
  const h = useHarness({ RATE_BOOKINGS_PER_HOUR: '2', RATE_MANAGE_PER_15_MIN: '2', RATE_LOGIN_PER_15_MIN: '2' });
  const post = (ip: string, secretHeader?: string) =>
    h.call('POST', '/appointments', {
      body: booking({ doctorSlug: 'nobody' }),
      headers: { 'x-client-ip': ip, ...(secretHeader ? { 'x-proxy-secret': secretHeader } : {}) },
    });

  it('checks the database and sets protective headers', async () => {
    const reply = await h.call('GET', '/health/db');
    expect(reply.body.data).toEqual({ status: 'ok' });
    expect(reply.headers.get('x-content-type-options')).toBe('nosniff');
    expect(reply.headers.get('cache-control')).toBe('no-store');
    expect(reply.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('ignores x-client-ip without the right secret', async () => {
    expect((await post('1.1.1.1')).status).toBe(404);
    expect((await post('2.2.2.2', 'wrong')).status).toBe(404);
    const third = await post('3.3.3.3');
    expect(third.status).toBe(429);
    expect(third.body.error.code).toBe('RATE_LIMITED');
  });

  it('limits each forwarded address separately and resets after the window', async () => {
    for (const expected of [404, 404, 429]) expect((await post('1.1.1.1', PROXY_SECRET)).status).toBe(expected);
    expect((await post('2.2.2.2', PROXY_SECRET)).status).toBe(404);
    h.setNow('2026-12-28T09:00:01+05:30');
    expect((await post('1.1.1.1', PROXY_SECRET)).status).toBe(404);
  });

  it('counts simultaneous hits atomically', async () => {
    const replies = await Promise.all(Array.from({ length: 6 }, () => post('9.9.9.9', PROXY_SECRET)));
    expect(replies.filter((reply) => reply.status === 429)).toHaveLength(4);
  });

  it('prunes rows whose window has ended', async () => {
    await post('1.1.1.1', PROXY_SECRET);
    h.setNow('2026-12-28T10:00:00+05:30');
    await post('2.2.2.2', PROXY_SECRET);
    const left = await h.db.select().from(rateLimits);
    expect(left.map((row) => row.key.split(':')[0]).sort()).toEqual(['book', 'book-day', 'book-day']);
  });

  it('shares one limit between lookup, cancel and reschedule', async () => {
    const body = { reference: 'KK-AAAAAA', phone: '9876543210' };
    expect((await h.call('POST', '/appointments/lookup', { body })).status).toBe(404);
    expect((await h.call('POST', '/appointments/cancel', { body })).status).toBe(404);
    expect((await h.call('POST', '/appointments/reschedule', { body })).status).toBe(429);
  });

  it('has a second, daily limit on bookings that outlives the hourly one', async () => {
    const daily = await createHarness({ RATE_BOOKINGS_PER_DAY: '3', RATE_BOOKINGS_PER_HOUR: '2' });
    await daily.reset();
    const attempt = () => daily.call('POST', '/appointments', { body: booking({ doctorSlug: 'nobody' }) });
    for (const expected of [404, 404, 429]) expect((await attempt()).status).toBe(expected);
    daily.setNow('2026-12-28T10:00:00+05:30');
    expect((await attempt()).status).toBe(404);
    expect((await attempt()).status).toBe(429);
    daily.setNow('2026-12-29T08:00:01+05:30');
    expect((await attempt()).status).toBe(404);
    await daily.close();
  });

  it('counts a whole IPv6 home network as one address', async () => {
    for (const [host, expected] of [['1', 404], ['2', 404], ['3', 429]] as const) {
      expect((await post(`2405:201:1:2::${host}`, PROXY_SECRET)).status).toBe(expected);
    }
  });

  it('does not let a stranger lock the real administrator out', async () => {
    const login = (ip: string, password: string) =>
      h.call('POST', '/staff/login', {
        body: { ...ADMIN, password },
        headers: { 'x-client-ip': ip, 'x-proxy-secret': PROXY_SECRET },
      });
    for (const expected of [401, 401, 429, 429]) expect((await login('6.6.6.6', 'nope')).status).toBe(expected);
    expect((await login('1.0.0.1', ADMIN.password)).status).toBe(200);
  });

  it('still limits login per email across many addresses, at fifty times the rate', async () => {
    const login = (ip: string) =>
      h.call('POST', '/staff/login', {
        body: { email: 'x@example.org', password: 'nope' },
        headers: { 'x-client-ip': ip, 'x-proxy-secret': PROXY_SECRET },
      });
    const replies = await Promise.all(Array.from({ length: 101 }, (_, i) => login(`1.0.0.${i + 1}`)));
    expect(replies.filter((reply) => reply.status === 401)).toHaveLength(100);
    expect(replies.filter((reply) => reply.status === 429)).toHaveLength(1);
  }, 60_000);

  it('refuses oversized, non-JSON and broken bodies', async () => {
    const big = await h.call('POST', '/enquiries', { body: { message: 'a'.repeat(33 * 1024) } });
    const broken = await h.call('POST', '/enquiries', { body: '{nope' });
    const plain = await h.call('POST', '/enquiries', { body: '{}', headers: { 'content-type': 'text/plain' } });
    for (const reply of [big, broken, plain]) {
      expect(reply.status).toBe(400);
      expect(reply.body.error.code).toBe('VALIDATION');
    }
  });

  it('uses the envelope for unknown routes', async () => {
    const reply = await h.call('GET', '/nope');
    expect(reply.status).toBe(404);
    expect(reply.body).toMatchObject({ success: false, data: null, error: { code: 'NOT_FOUND' } });
  });
});
