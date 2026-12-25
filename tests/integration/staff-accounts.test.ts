import { describe, expect, it } from 'vitest';
import { ADMIN } from '../helpers/fixtures.js';
import { useHarness } from '../helpers/setup.js';

const h = useHarness();
const PASSWORD = 'long-enough-password';
const login = (email: string, password: string) =>
  h.call('POST', '/staff/login', { body: { email, password } });

const fresh = (overrides = {}) => ({
  name: 'Ravi', email: 'ravi@example.org', role: 'desk', password: PASSWORD, ...overrides,
});

async function setUp() {
  const admin = await h.signIn();
  const create = (overrides = {}) => admin('POST', '/staff/accounts', fresh(overrides));
  const me = (await admin('GET', '/staff/me')).body.data;
  return { admin, create, me };
}

describe('accounts', () => {
  it('creates, lists by name and never shows the hash', async () => {
    const { admin, create } = await setUp();
    const desk = await create();
    expect(desk.status).toBe(201);
    expect(desk.body.data).toEqual({
      id: expect.any(String), name: 'Ravi', email: 'ravi@example.org', role: 'desk', doctor: null,
      active: true, createdAt: expect.stringMatching(/^\d{4}-.*Z$/),
    });
    const doctor = await create({ name: 'Asha', email: 'asha@example.org', role: 'doctor', doctorSlug: 'asha' });
    expect(doctor.body.data.doctor).toEqual({ slug: 'asha', name: 'Dr. asha' });
    const list = (await admin('GET', '/staff/accounts')).body.data;
    expect(list.map((a: any) => a.name)).toEqual(['Admin', 'Asha', 'Ravi']);
    expect(JSON.stringify(list)).not.toContain('scrypt');
    const signedIn = await login('asha@example.org', PASSWORD);
    expect(signedIn.body.data).toEqual({
      id: doctor.body.data.id, name: 'Asha', email: 'asha@example.org', role: 'doctor',
      doctor: { slug: 'asha', name: 'Dr. asha' },
    });
  });

  it('refuses an email that is taken in any letter case', async () => {
    const { create } = await setUp();
    const reply = await create({ email: ' ADMIN@Example.org ' });
    expect([reply.status, reply.body.error.code]).toEqual([409, 'EMAIL_TAKEN']);
    const pair = await Promise.all([create(), create({ email: 'Ravi@example.org' })]);
    expect(pair.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it.each([
    ['doctorSlug', 'required', { role: 'doctor' }],
    ['doctorSlug', 'invalid', { role: 'doctor', doctorSlug: 'ghost' }],
    ['doctorSlug', 'invalid', { role: 'desk', doctorSlug: 'asha' }],
    ['doctorSlug', 'invalid', { role: 'admin', doctorSlug: 'asha' }],
    ['role', 'invalid', { role: 'owner' }],
    ['password', 'out_of_range', { password: 'short' }],
    ['password', 'too_long', { password: 'x'.repeat(201) }],
    ['email', 'invalid', { email: 'nope' }],
    ['name', 'required', { name: ' ' }],
  ])('validates %s as %s', async (field, code, overrides) => {
    const { create } = await setUp();
    const reply = await create(overrides);
    expect([reply.status, reply.body.error.fields]).toEqual([400, { [field]: code }]);
  });

  it('renames without ending sessions', async () => {
    const { admin, create } = await setUp();
    const { id } = (await create()).body.data;
    const session = await h.signIn('ravi@example.org', PASSWORD);
    const reply = await admin('PATCH', `/staff/accounts/${id}`, { name: 'Ravi K' });
    expect(reply.body.data.name).toBe('Ravi K');
    expect((await session('GET', '/staff/me')).body.data.name).toBe('Ravi K');
  });

  it('switching off ends sessions for good and answers login like a wrong password', async () => {
    const { admin, create } = await setUp();
    const { id } = (await create()).body.data;
    const session = await h.signIn('ravi@example.org', PASSWORD);
    const off = await admin('PATCH', `/staff/accounts/${id}`, { active: false });
    expect(off.body.data.active).toBe(false);
    expect((await session('GET', '/staff/me')).status).toBe(401);
    const refused = await login('ravi@example.org', PASSWORD);
    expect(refused.status).toBe(401);
    expect(refused.body).toEqual((await login('ravi@example.org', 'wrong')).body);
    await admin('PATCH', `/staff/accounts/${id}`, { active: true });
    expect((await session('GET', '/staff/me')).status).toBe(401);
    expect((await login('ravi@example.org', PASSWORD)).status).toBe(200);
  });

  it('a new password set by the administrator ends sessions', async () => {
    const { admin, create } = await setUp();
    const { id } = (await create()).body.data;
    const session = await h.signIn('ravi@example.org', PASSWORD);
    expect((await admin('PATCH', `/staff/accounts/${id}`, { password: 'another-password' })).status).toBe(200);
    expect((await session('GET', '/staff/me')).status).toBe(401);
    expect((await login('ravi@example.org', 'another-password')).status).toBe(200);
  });

  it('cannot switch off the own account, however the id is written', async () => {
    const { admin, me } = await setUp();
    for (const id of [me.id, me.id.toUpperCase()]) {
      const reply = await admin('PATCH', `/staff/accounts/${id}`, { active: false });
      expect([reply.status, reply.body.error.code]).toEqual([403, 'FORBIDDEN']);
    }
    expect((await admin('PATCH', `/staff/accounts/${me.id}`, { active: true })).status).toBe(200);
  });

  it('never lets two administrators switch each other off at once', async () => {
    const { admin, me } = await setUp();
    const second = await h.addStaff('admin', 'second@example.org');
    const other = await h.signIn('second@example.org');
    await Promise.all([
      admin('PATCH', `/staff/accounts/${second.id}`, { active: false }),
      other('PATCH', `/staff/accounts/${me.id}`, { active: false }),
    ]);
    const replies = [await admin('GET', '/staff/me'), await other('GET', '/staff/me')];
    expect(replies.map((r) => r.status).sort()).toEqual([200, 401]);
  });

  it('answers NOT_FOUND and refuses an empty change', async () => {
    const { admin, me } = await setUp();
    for (const id of ['00000000-0000-0000-0000-000000000000', 'abc']) {
      expect((await admin('PATCH', `/staff/accounts/${id}`, { name: 'x' })).status).toBe(404);
    }
    expect((await admin('PATCH', `/staff/accounts/${me.id}`, {})).status).toBe(400);
    expect((await admin('PATCH', `/staff/accounts/${me.id}`, { role: 'desk' })).status).toBe(400);
  });
});

describe('own password', () => {
  const next = 'my-new-long-password';

  it('ends every other session and keeps this one', async () => {
    const here = await h.signIn();
    const elsewhere = await h.signIn();
    const cookie = (await login(ADMIN.email, ADMIN.password)).headers.get('set-cookie')!.split(';')[0]!;
    const reply = await h.call('POST', '/staff/password', {
      body: { current: ADMIN.password, next }, headers: { cookie, 'x-requested-with': 'kk-staff' },
    });
    expect(reply.body.data).toEqual({ ok: true });
    const renewed = reply.headers.get('set-cookie')!.split(';')[0]!;
    expect((await h.call('GET', '/staff/me', { headers: { cookie: renewed } })).status).toBe(200);
    for (const old of [here, elsewhere]) expect((await old('GET', '/staff/me')).status).toBe(401);
    expect((await login(ADMIN.email, next)).status).toBe(200);
    expect((await login(ADMIN.email, ADMIN.password)).status).toBe(401);
  });

  it('refuses a wrong current or a short new password', async () => {
    const staff = await h.signIn();
    const wrong = await staff('POST', '/staff/password', { current: 'nope', next });
    expect([wrong.status, wrong.body.error.fields]).toEqual([400, { current: 'invalid' }]);
    const short = await staff('POST', '/staff/password', { current: ADMIN.password, next: 'short' });
    expect(Object.keys(short.body.error.fields)).toEqual(['next']);
    expect((await staff('GET', '/staff/me')).status).toBe(200);
  });

  it('has its own limit, so strangers at the sign-in cannot block it', async () => {
    const limited = await h.signIn();
    let last = 0;
    for (let i = 0; i < 11 && last !== 429; i += 1) {
      expect(last === 0 || last === 400).toBe(true);
      last = (await limited('POST', '/staff/password', { current: 'nope', next })).status;
    }
    expect(last).toBe(429);
    // Signing in still works: the two are counted apart.
    expect((await login(ADMIN.email, ADMIN.password)).status).toBe(200);
  }, 60_000);

  it('is the only way to change your own password, because it asks for the present one', async () => {
    const { admin, me } = await setUp();
    expect((await admin('PATCH', `/staff/accounts/${me.id}`, { password: next })).status).toBe(403);
    expect((await login(ADMIN.email, ADMIN.password)).status).toBe(200);
  });
});
