import { describe, expect, it } from 'vitest';
import { deskBooking } from '../helpers/desk.js';
import { MONDAY, TUESDAY } from '../helpers/fixtures.js';
import { useHarness } from '../helpers/setup.js';

const h = useHarness();
const ROLES = ['admin', 'desk', 'doctor'] as const;
type Role = (typeof ROLES)[number];

/** One booking and one leave each for `asha` (the signed-in doctor) and `bina`. */
async function setUp(role: Role) {
  const admin = await h.signIn();
  const make = async (overrides = {}) =>
    (await admin('POST', '/staff/appointments', deskBooking(overrides))).body.data.id as string;
  const leave = async (slug: string) =>
    (await admin('POST', `/staff/doctors/${slug}/leave`, { from: '2027-01-10', to: '2027-01-10' })).body.data.id as string;
  const ids = {
    own: await make({ patientName: 'Own' }),
    other: await make({ patientName: 'Other', doctorSlug: 'bina', time: '09:00' }),
    ownLeave: await leave('asha'),
    otherLeave: await leave('bina'),
    admin: (await admin('GET', '/staff/me')).body.data.id as string,
  };
  if (role === 'admin') return { call: admin, ids };
  await h.addStaff(role, `${role}@example.org`, role === 'doctor' ? 'asha' : undefined);
  return { call: await h.signIn(`${role}@example.org`), ids };
}

type Ids = Awaited<ReturnType<typeof setUp>>['ids'];
type Request = [method: string, path: string, body?: unknown];
const seen = { date: MONDAY, time: '10:00' };
const everyone: readonly Role[] = ROLES;
const office: readonly Role[] = ['admin', 'desk'];
const admins: readonly Role[] = ['admin'];
const account = { name: 'New', email: 'new@example.org', role: 'desk', password: 'long-enough-password' };

const TABLE: [name: string, allowed: readonly Role[], request: (ids: Ids) => Request][] = [
  ['see appointments', everyone, () => ['GET', '/staff/appointments']],
  ['see summary', everyone, () => ['GET', '/staff/summary']],
  ['see self', everyone, () => ['GET', '/staff/me']],
  ['mark confirmed', everyone, (i) => ['PATCH', `/staff/appointments/${i.own}`, { status: 'confirmed', ...seen }]],
  ['mark seen', everyone, (i) => ['PATCH', `/staff/appointments/${i.own}`, { status: 'completed', ...seen }]],
  ['mark missed', everyone, (i) => ['PATCH', `/staff/appointments/${i.own}`, { status: 'no_show', ...seen }]],
  ['cancel', office, (i) => ['PATCH', `/staff/appointments/${i.own}`, { status: 'cancelled', ...seen }]],
  ['put back to booked', office, (i) => ['PATCH', `/staff/appointments/${i.own}`, { status: 'booked', ...seen }]],
  ['create', office, () => ['POST', '/staff/appointments', deskBooking({ time: '10:15' })]],
  ['move', office, (i) => ['POST', `/staff/appointments/${i.own}/move`, { date: TUESDAY, time: '10:00', from: seen }]],
  ['correct details', office, (i) => ['PATCH', `/staff/appointments/${i.own}/details`, { age: 5 }]],
  ['read leave', everyone, () => ['GET', '/staff/doctors/asha/leave']],
  ['add leave', everyone, () => ['POST', '/staff/doctors/asha/leave', { from: TUESDAY, to: TUESDAY }]],
  ['remove leave', everyone, (i) => ['DELETE', `/staff/leave/${i.ownLeave}`]],
  ['read doctors', everyone, () => ['GET', '/staff/doctors']],
  ['read availability', everyone, () => ['GET', '/staff/doctors/asha/availability']],
  ['doctor settings', office, () => ['PATCH', '/staff/doctors/asha', { bookingMode: 'call' }]],
  ['weekly hours', office, () => ['PUT', '/staff/doctors/asha/sessions', { sessions: [] }]],
  ['read messages', office, () => ['GET', '/staff/inbox?type=enquiry']],
  ['answer messages', office, () => ['PATCH', '/staff/inbox/enquiry/00000000-0000-0000-0000-000000000000', { status: 'closed' }]],
  ['posters', office, () => ['GET', '/staff/posters']],
  ['list accounts', admins, () => ['GET', '/staff/accounts']],
  ['create account', admins, () => ['POST', '/staff/accounts', account]],
  ['change account', admins, (i) => ['PATCH', `/staff/accounts/${i.admin}`, { name: 'Renamed' }]],
];

const CELLS = TABLE.flatMap(([name, allowed, request]) =>
  ROLES.map((role) => ({ name, role, allowed: allowed.includes(role), request })),
);

describe('permission table', () => {
  it.each(CELLS)('$role: $name (allowed: $allowed)', async ({ role, allowed, request }) => {
    const { call, ids } = await setUp(role);
    const [method, path, body] = request(ids);
    const reply = await call(method, path, body);
    if (!allowed) {
      expect([reply.status, reply.body.error?.code]).toEqual([403, 'FORBIDDEN']);
    } else {
      // The inbox row used here does not exist; reaching the lookup proves the role was let through.
      expect([200, 201, path.startsWith('/staff/inbox/') ? 404 : 200]).toContain(reply.status);
    }
  });
});

describe('doctor scope', () => {
  it('lists, filters and sums only the own rows', async () => {
    const { call } = await setUp('doctor');
    const list = await call('GET', '/staff/appointments');
    expect(list.body.data.map((r: any) => r.patientName)).toEqual(['Own']);
    expect(list.body.meta.total).toBe(1);
    expect((await call('GET', '/staff/appointments?doctor=asha')).body.meta.total).toBe(1);
    expect((await call('GET', '/staff/appointments?doctor=bina')).status).toBe(404);
    expect((await call('GET', '/staff/appointments?q=Other')).body.meta.total).toBe(0);
    await h.call('POST', '/feedback', { body: { name: 'n', rating: 3, message: 'm', mayPublish: false } });
    const { data } = (await call('GET', '/staff/summary')).body;
    expect(data.today.total).toBe(1);
    expect(data.next7Days[0].count).toBe(1);
    expect(data.byDoctorToday).toEqual([{ slug: 'asha', name: 'Dr. asha', count: 1 }]);
    expect(data.newMessages).toEqual({ enquiries: 0, applications: 0, feedback: 0 });
  });

  it('counts and lists only own stranded bookings', async () => {
    const { call } = await setUp('doctor');
    const admin = await h.signIn();
    for (const slug of ['asha', 'bina']) {
      await admin('POST', `/staff/doctors/${slug}/leave`, { from: MONDAY, to: MONDAY });
    }
    expect((await admin('GET', '/staff/summary')).body.data.needsCall).toBe(2);
    expect((await call('GET', '/staff/summary')).body.data.needsCall).toBe(1);
    expect((await call('GET', '/staff/appointments?needsCall=true')).body.meta.total).toBe(1);
  });

  it('sees no other appointment, leave or profile', async () => {
    const { call, ids } = await setUp('doctor');
    const requests: Request[] = [
      ['PATCH', `/staff/appointments/${ids.other}`, { status: 'completed', date: MONDAY, time: '09:00' }],
      ['GET', '/staff/doctors/bina/leave'],
      ['POST', '/staff/doctors/bina/leave', { from: TUESDAY, to: TUESDAY }],
      ['DELETE', `/staff/leave/${ids.otherLeave}`],
      ['GET', '/staff/doctors/bina/availability'],
    ];
    for (const [method, path, body] of requests) {
      const reply = await call(method, path, body);
      expect([path, reply.status, reply.body.error?.code]).toEqual([path, 404, 'NOT_FOUND']);
    }
    const admin = await h.signIn();
    expect((await admin('GET', '/staff/appointments?doctor=bina')).body.data[0].status).toBe('confirmed');
    expect((await admin('GET', '/staff/doctors/bina/leave')).body.data).toHaveLength(1);
    const doctors = (await call('GET', '/staff/doctors')).body.data;
    expect(doctors.map((d: any) => d.slug)).toEqual(['asha']);
  });

  it('gives a doctor account without a doctor nothing at all', async () => {
    await setUp('admin');
    await h.addStaff('doctor', 'loose@example.org');
    const call = await h.signIn('loose@example.org');
    expect((await call('GET', '/staff/appointments')).body.meta.total).toBe(0);
    expect((await call('GET', '/staff/doctors')).body.data).toEqual([]);
    expect((await call('GET', '/staff/summary')).body.data.today.total).toBe(0);
  });
});
