import { describe, expect, it } from 'vitest';
import { doctors } from '../../src/db/schema.js';
import { readDirectory, seed, seedDirectory, seedStaff } from '../../src/db/seed.js';
import { directory, MONDAY, SUNDAY, TUESDAY } from '../helpers/fixtures.js';
import { booking } from '../helpers/harness.js';
import { useHarness } from '../helpers/setup.js';

const h = useHarness();

describe('directory', () => {
  it('lists active doctors in seed order with no internal fields', async () => {
    const { data } = (await h.call('GET', '/directory')).body;
    expect(data.specialities.map((s: any) => s.slug)).toEqual(['surgery', 'heart']);
    expect(data.doctors.map((d: any) => d.slug)).toEqual(['asha', 'bina', 'call-only']);
    expect(data.doctors[0]).not.toHaveProperty('id');
    expect(data.doctors[0].sessions).toHaveLength(7);
    const staff = await h.signIn();
    await staff('PATCH', '/staff/doctors/bina', { active: false });
    expect((await h.call('GET', '/directory')).body.data.doctors).toHaveLength(2);
    expect((await h.call('GET', '/doctors/bina/availability')).status).toBe(404);
  });
});

describe('seeding', () => {
  it('never overwrites staff edits and adds no duplicates', async () => {
    await h.db.update(doctors).set({ bookingMode: 'call' });
    await seedDirectory(h.db, directory);
    const rows = await h.db.select().from(doctors);
    expect(rows).toHaveLength(3);
    expect(rows.every((row) => row.bookingMode === 'call')).toBe(true);
  });

  it('loads the real directory file, whose hours satisfy the quarter-hour rule', async () => {
    const real = await readDirectory();
    const times = real.doctors.flatMap((d) => d.sessions.flatMap((s) => [s.start, s.end]));
    expect(times.every((time) => Number(time.slice(3)) % 15 === 0)).toBe(true);
    await seed(h.db, {} as never);
    expect(await h.db.select().from(doctors)).toHaveLength(3 + real.doctors.length);
  });

  it('skips the staff account when the variables are missing', async () => {
    const warnings: string[] = [];
    await seedStaff(h.db, {} as never, (message) => warnings.push(message));
    expect(warnings).toHaveLength(1);
  });

  it('creates the first staff account once and never changes it again', async () => {
    const account = { STAFF_EMAIL: 'Desk@example.org', STAFF_PASSWORD: 'first-password', STAFF_NAME: 'Desk' };
    await seedStaff(h.db, account);
    await seedStaff(h.db, { ...account, STAFF_PASSWORD: 'other-password' });
    const login = (password: string) => h.call('POST', '/staff/login', { body: { email: 'desk@example.org', password } });
    expect((await login('first-password')).status).toBe(200);
    expect((await login('other-password')).status).toBe(401);
  });
});

describe('availability', () => {
  const get = async (slug: string, query = '') =>
    (await h.call('GET', `/doctors/${slug}/availability${query}`)).body.data;

  it('returns 14 days from today by default, with both Monday sessions', async () => {
    const days = await get('asha');
    expect(days).toHaveLength(14);
    expect(days[0]).toMatchObject({ date: MONDAY, weekday: 1, status: 'open' });
    expect(days[0].slots).toHaveLength(8);
    expect(days[6]).toEqual({ date: SUNDAY, weekday: 7, status: 'closed', slots: [] });
  });

  it('uses the Indian date while UTC is still on the previous day', async () => {
    h.setNow('2026-12-28T19:00:00Z');
    const [first] = await get('asha', '?days=1');
    expect(first.date).toBe(TUESDAY);
  });

  it('marks booked slots, hides past ones and full-day leave', async () => {
    await h.call('POST', '/appointments', { body: booking() });
    const [first] = await get('asha', `?from=${MONDAY}&days=1`);
    expect(first.slots[0]).toEqual({ time: '10:00', available: false });
    h.setNow(`${MONDAY}T10:00:00+05:30`);
    expect((await get('asha', '?days=1'))[0].slots[0].time).toBe('10:30');
    const staff = await h.signIn();
    await staff('POST', '/staff/doctors/asha/leave', { from: MONDAY, to: MONDAY });
    expect((await get('asha', '?days=1'))[0]).toMatchObject({ status: 'leave', slots: [] });
  });

  it('keeps call-only doctors closed and validates the query', async () => {
    expect((await get('call-only', '?days=2')).map((d: any) => d.status)).toEqual(['closed', 'closed']);
    for (const query of ['?days=0', '?days=32', '?from=2026-02-30']) {
      expect((await h.call('GET', `/doctors/asha/availability${query}`)).status).toBe(400);
    }
    expect((await h.call('GET', '/doctors/ghost/availability')).status).toBe(404);
  });

  it('finds the earliest free slot per online doctor, soonest first', async () => {
    const next = async (query = '') => (await h.call('GET', `/availability/next${query}`)).body.data;
    expect(await next()).toEqual([
      { doctorSlug: 'bina', date: MONDAY, time: '09:00' },
      { doctorSlug: 'asha', date: MONDAY, time: '10:00' },
    ]);
    expect(await next('?speciality=surgery')).toHaveLength(1);
    expect(await next('?speciality=unknown')).toEqual([]);
    h.setNow(`${MONDAY}T23:00:00+05:30`);
    expect((await next())[0]).toEqual({ doctorSlug: 'bina', date: TUESDAY, time: '09:00' });
  });
});
