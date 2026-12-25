import { describe, expect, it } from 'vitest';
import { MONDAY, TUESDAY } from '../helpers/fixtures.js';
import { booking } from '../helpers/harness.js';
import { useHarness } from '../helpers/setup.js';

const h = useHarness();
const session = (start: string, end: string, weekday = 1) => ({ weekday, start, end });

async function setUp() {
  const made = await h.call('POST', '/appointments', { body: booking() });
  const staff = await h.signIn();
  const reference = made.body.data.reference as string;
  const needsCall = async () => {
    const list = await staff('GET', '/staff/appointments?needsCall=true');
    const summary = await staff('GET', '/staff/summary');
    const lookup = await h.call('POST', '/appointments/lookup', { body: { reference, phone: '9876543210' } });
    const count = list.body.meta.total as number;
    expect(summary.body.data.needsCall).toBe(count);
    expect(lookup.body.data.needsCall).toBe(count === 1);
    return count;
  };
  return { staff, needsCall };
}

describe('doctors', () => {
  it('lists inactive ones and updates them', async () => {
    const { staff } = await setUp();
    const off = await staff('PATCH', '/staff/doctors/bina', { active: false });
    expect(off.body.data).toMatchObject({ slug: 'bina', active: false, id: expect.any(String) });
    expect((await staff('GET', '/staff/doctors')).body.data).toHaveLength(3);
    expect((await staff('PATCH', '/staff/doctors/bina', {})).status).toBe(400);
    expect((await staff('PATCH', '/staff/doctors/ghost', { active: true })).status).toBe(404);
  });

  it('strands bookings when hours, mode or activity change, without losing them', async () => {
    const { staff, needsCall } = await setUp();
    expect(await needsCall()).toBe(0);
    await staff('PATCH', '/staff/doctors/asha', { bookingMode: 'call' });
    expect(await needsCall()).toBe(1);
    await staff('PATCH', '/staff/doctors/asha', { bookingMode: 'online' });
    await staff('PUT', '/staff/doctors/asha/sessions', { sessions: [session('11:00', '12:00')] });
    expect(await needsCall()).toBe(1);
    await staff('PUT', '/staff/doctors/asha/sessions', { sessions: [session('09:00', '12:00')] });
    expect(await needsCall()).toBe(0);
    await staff('PUT', '/staff/doctors/asha/sessions', { sessions: [] });
    expect(await needsCall()).toBe(1);
  });

  it('accepts adjacent sessions and rejects invalid ones', async () => {
    const { staff } = await setUp();
    const put = (sessions: object[]) => staff('PUT', '/staff/doctors/asha/sessions', { sessions });
    expect((await put([session('09:00', '10:00'), session('10:00', '10:15')])).status).toBe(200);
    const many = Array.from({ length: 22 }, (_, i) => session('09:00', '09:15', (i % 7) + 1));
    const bad = [
      [session('10:00', '10:00')], [session('11:00', '10:00')], [session('10:05', '11:00')],
      [session('10:00', '11:10')], [session('09:00', '10:00'), session('09:45', '11:00')],
      [session('09:00', '10:00', 8)], many,
    ];
    for (const sessions of bad) expect((await put(sessions)).status).toBe(400);
  });
});

describe('leave', () => {
  const path = '/staff/doctors/asha/leave';

  it('blocks part of a day, counts affected bookings and can be removed', async () => {
    const { staff, needsCall } = await setUp();
    const made = await staff('POST', path, { from: MONDAY, to: TUESDAY, start: '10:00', end: '10:30', note: 'theatre' });
    expect(made.status).toBe(201);
    expect(made.body.data).toMatchObject({ from: MONDAY, to: TUESDAY, start: '10:00', end: '10:30',
      note: 'theatre', affectedAppointments: 1 });
    expect(await needsCall()).toBe(1);
    const days = (await h.call('GET', '/doctors/asha/availability?days=1')).body.data;
    expect(days[0].slots[0].time).toBe('10:30');
    const blocked = await h.call('POST', '/appointments', { body: booking({ time: '10:15' }) });
    expect(blocked.body.error.code).toBe('SLOT_UNAVAILABLE');
    expect((await staff('GET', path)).body.data).toHaveLength(1);
    expect((await staff('DELETE', `/staff/leave/${made.body.data.id}`)).body.data).toEqual({ ok: true });
    expect((await staff('DELETE', `/staff/leave/${made.body.data.id}`)).status).toBe(404);
    expect(await needsCall()).toBe(0);
  });

  it('keeps full-day leave fields null and lists only current leave', async () => {
    const { staff } = await setUp();
    const made = await staff('POST', path, { from: MONDAY, to: MONDAY });
    expect(made.body.data).toMatchObject({ start: null, end: null, note: null, affectedAppointments: 1 });
    h.setNow(`${TUESDAY}T08:00:00+05:30`);
    const again = await h.signIn();
    expect((await again('GET', path)).body.data).toEqual([]);
  });

  it('validates the range', async () => {
    const { staff } = await setUp();
    for (const body of [
      { from: TUESDAY, to: MONDAY },
      { from: MONDAY, to: MONDAY, start: '10:00' },
      { from: MONDAY, to: MONDAY, start: '11:00', end: '10:00' },
      { from: '2026-12-01', to: '2026-12-02' },
    ]) {
      expect((await staff('POST', path, body)).status).toBe(400);
    }
  });
});

describe('inbox', () => {
  it('pages rows newest first with explicit shapes and per-type statuses', async () => {
    const { staff } = await setUp();
    const enquiry = { name: 'A', phone: '9876543210', topic: 'records', message: 'first', consent: true };
    await h.call('POST', '/enquiries', { body: enquiry });
    h.setNow(`${MONDAY}T08:01:00+05:30`);
    await h.call('POST', '/enquiries', { body: { ...enquiry, message: 'second' } });
    await h.call('POST', '/applications', { body: { name: 'B', phone: '9876543210', email: 'b@example.org',
      department: 'ICU', qualification: 'BSc', experienceYears: 2, consent: true } });
    await h.call('POST', '/feedback', { body: { name: 'C', rating: 2, message: 'ok', mayPublish: true } });

    const page = await staff('GET', '/staff/inbox?type=enquiry&limit=1');
    expect(page.body.meta).toEqual({ total: 2, page: 1, limit: 1 });
    expect(page.body.data[0]).toEqual({ id: expect.any(String), name: 'A', phone: '9876543210', email: null,
      topic: 'records', message: 'second', status: 'new', createdAt: expect.any(String) });
    const [application] = (await staff('GET', '/staff/inbox?type=application')).body.data;
    expect(Object.keys(application).sort()).toEqual(['createdAt', 'department', 'email', 'experienceYears',
      'id', 'message', 'name', 'phone', 'qualification', 'status']);

    const [review] = (await staff('GET', '/staff/inbox?type=feedback')).body.data;
    const set = (type: string, id: string, status: string) =>
      staff('PATCH', `/staff/inbox/${type}/${id}`, { status });
    expect((await set('feedback', review.id, 'closed')).status).toBe(400);
    expect((await set('feedback', review.id, 'approved')).body.data.status).toBe('approved');
    expect((await h.call('GET', '/feedback')).body.data).toHaveLength(1);
    expect((await set('enquiry', page.body.data[0].id, 'in_progress')).status).toBe(200);
    expect((await staff('GET', '/staff/inbox?type=enquiry&status=new')).body.meta.total).toBe(1);
    expect((await set('nothing', review.id, 'new')).status).toBe(404);
    expect((await set('enquiry', review.id, 'new')).status).toBe(404);
    expect((await staff('GET', '/staff/inbox?type=feedback&status=closed')).status).toBe(400);
    expect((await staff('GET', '/staff/inbox')).status).toBe(400);
  });
});
