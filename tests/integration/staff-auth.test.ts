import { afterEach, describe, expect, it, vi } from 'vitest';
import { staff as staffTable } from '../../src/db/schema.js';
import { resetStaffPassword } from '../../src/db/seed.js';
import { ADMIN } from '../helpers/fixtures.js';
import { useHarness } from '../helpers/setup.js';

const h = useHarness();
const login = (body: unknown) => h.call('POST', '/staff/login', { body });

afterEach(() => vi.restoreAllMocks());

describe('password reset', () => {
  const next = { STAFF_EMAIL: 'Admin@example.org', STAFF_PASSWORD: 'a-brand-new-password' };

  it('replaces the password and ends every open session', async () => {
    const staff = await h.signIn();
    expect(await resetStaffPassword(h.db, next)).toBe(true);
    expect((await staff('GET', '/staff/me')).status).toBe(401);
    expect((await login(ADMIN)).status).toBe(401);
    expect((await login({ email: ADMIN.email, password: next.STAFF_PASSWORD })).status).toBe(200);
  });

  it('changes nothing for an unknown email or missing settings', async () => {
    expect(await resetStaffPassword(h.db, { ...next, STAFF_EMAIL: 'who@example.org' })).toBe(false);
    expect(await resetStaffPassword(h.db, { STAFF_EMAIL: ADMIN.email })).toBe(false);
    expect((await login(ADMIN)).status).toBe(200);
  });
});

describe('audit log', () => {
  it('records who changed what and failed sign-ins, without patient data or emails', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const staff = await h.signIn();
    await staff('GET', '/staff/me');
    await staff('PATCH', '/staff/doctors/asha', { active: false });
    await login({ ...ADMIN, password: 'nope' });
    const entries = info.mock.calls.map(([line]) => JSON.parse(line as string));
    expect(entries).toEqual([
      { level: 'info', event: 'staff-write', requestId: expect.any(String), staffId: expect.any(String),
        method: 'PATCH', path: '/api/v1/staff/doctors/asha', status: 200 },
      { level: 'info', event: 'login-failed', requestId: expect.any(String) },
    ]);
  });
});

describe('staff sign in', () => {
  it('sets a locked-down 8 hour cookie', async () => {
    const reply = await login({ ...ADMIN, email: 'Admin@Example.org' });
    expect(reply.body.data).toEqual({
      id: expect.any(String), name: 'Admin', email: ADMIN.email, role: 'admin', doctor: null,
    });
    const cookie = reply.headers.get('set-cookie')!;
    for (const part of ['kk_staff=', 'HttpOnly', 'SameSite=Strict', 'Path=/', 'Max-Age=28800']) {
      expect(cookie).toContain(part);
    }
  });

  it('answers the same for a wrong password and an unknown email', async () => {
    const wrong = await login({ ...ADMIN, password: 'nope' });
    const unknown = await login({ email: 'who@example.org', password: 'nope' });
    expect(wrong.status).toBe(401);
    expect(wrong.body).toEqual(unknown.body);
  });

  it.each([
    ['GET', '/staff/me'], ['GET', '/staff/summary'], ['GET', '/staff/appointments'], ['GET', '/staff/doctors'],
    ['GET', '/staff/inbox?type=enquiry'], ['POST', '/staff/logout'], ['PATCH', '/staff/doctors/asha'],
    ['PUT', '/staff/doctors/asha/sessions'], ['DELETE', '/staff/leave/1'],
  ])('needs a cookie for %s %s', async (method, path) => {
    const reply = await h.call(method, path, { headers: { 'x-requested-with': 'kk-staff' } });
    expect(reply.status).toBe(401);
    expect(reply.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('needs the custom header on writes but not on reads', async () => {
    const cookie = (await login(ADMIN)).headers.get('set-cookie')!.split(';')[0]!;
    expect((await h.call('GET', '/staff/me', { headers: { cookie } })).status).toBe(200);
    const write = await h.call('PATCH', '/staff/doctors/asha', { body: { active: false }, headers: { cookie } });
    expect(write.status).toBe(403);
    expect((await h.call('POST', '/staff/logout', { headers: { cookie } })).status).toBe(403);
  });

  it('rejects expired, forged and orphaned sessions, and clears on logout', async () => {
    const staff = await h.signIn();
    expect((await staff('GET', '/staff/me')).status).toBe(200);
    expect((await staff('POST', '/staff/logout')).headers.get('set-cookie')).toContain('Max-Age=0');
    const forged = await h.call('GET', '/staff/me', { headers: { cookie: 'kk_staff=a.b.c' } });
    expect(forged.status).toBe(401);
    h.setNow('2026-12-28T16:00:01+05:30');
    expect((await staff('GET', '/staff/me')).status).toBe(401);
    h.setNow('2026-12-28T09:00:00+05:30');
    await h.db.delete(staffTable);
    expect((await staff('GET', '/staff/me')).status).toBe(401);
  });
});
