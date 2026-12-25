import { describe, expect, it } from 'vitest';
import { MONDAY, TUESDAY } from '../helpers/fixtures.js';
import { booking } from '../helpers/harness.js';
import { useHarness } from '../helpers/setup.js';

const h = useHarness();
const book = (overrides = {}) => h.call('POST', '/appointments', { body: booking(overrides) });

async function setUp() {
  await book({ patientName: 'Zed %_', phone: '9000000001', time: '10:15' });
  await book({ patientName: 'Amy', phone: '9000000002', doctorSlug: 'bina', time: '09:00' });
  await book({ patientName: 'Tom', phone: '9000000003', date: TUESDAY, age: 40, gender: 'male', reason: 'knee' });
  const staff = await h.signIn();
  const list = async (query = '') => staff('GET', `/staff/appointments${query}`);
  return { staff, list };
}

describe('staff appointments', () => {
  it('lists full rows by date then time with paging', async () => {
    const { list } = await setUp();
    const reply = await list('?limit=2');
    expect(reply.body.meta).toEqual({ total: 3, page: 1, limit: 2 });
    expect(reply.body.data.map((r: any) => r.patientName)).toEqual(['Amy', 'Zed %_']);
    const [last] = (await list('?limit=2&page=2')).body.data;
    expect(last).toMatchObject({ patientName: 'Tom', phone: '9000000003', email: null, age: 40,
      gender: 'male', reason: 'knee', language: 'en', needsCall: false });
    expect(last.createdAt).toMatch(/^\d{4}-.*Z$/);
    expect(last).not.toHaveProperty('requestId');
  });

  it('filters and searches, treating wildcards literally', async () => {
    const { list } = await setUp();
    const count = async (query: string) => (await list(query)).body.meta.total;
    expect(await count(`?from=${TUESDAY}&to=${TUESDAY}`)).toBe(1);
    expect(await count('?doctor=bina')).toBe(1);
    expect(await count('?status=cancelled')).toBe(0);
    expect(await count('?q=%25_')).toBe(1);
    expect(await count('?q=amy')).toBe(1);
    expect(await count('?q=%2B91%2090000-00003')).toBe(1);
    const reference = (await list('?q=amy')).body.data[0].reference;
    expect(await count(`?q=${reference.toLowerCase()}`)).toBe(1);
    expect((await list('?limit=101')).status).toBe(400);
  });

  it('changes status only when the screen is current', async () => {
    const { staff, list } = await setUp();
    const [row] = (await list('?q=amy')).body.data;
    const patch = (body: object) => staff('PATCH', `/staff/appointments/${row.id}`, body);
    const seen = { date: MONDAY, time: '09:00' };

    const stale = await patch({ status: 'confirmed', date: MONDAY, time: '09:15' });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('STALE');
    expect((await patch({ status: 'confirmed', ...seen })).body.data.status).toBe('confirmed');
    expect((await patch({ status: 'completed', ...seen })).body.data.status).toBe('completed');
    // The doctor has seen the patient; a desk that still shows "confirmed" must not cancel the visit.
    expect((await patch({ status: 'cancelled', was: 'confirmed', ...seen })).body.error.code).toBe('STALE');
    expect((await patch({ status: 'cancelled', ...seen })).body.error.code).toBe('NOT_CHANGEABLE');
    expect((await patch({ status: 'confirmed', was: 'completed', ...seen })).body.data.status).toBe('confirmed');
    expect((await patch({ status: 'cancelled', was: 'confirmed', ...seen })).body.data.status).toBe('cancelled');
    expect((await patch({ status: 'booked', ...seen })).body.error.code).toBe('NOT_CHANGEABLE');
    expect((await patch({ status: 'booked', date: TUESDAY, time: '09:00' })).body.error.code).toBe('NOT_CHANGEABLE');
    expect((await patch({ status: 'booked' })).status).toBe(400);
  });

  it('answers NOT_FOUND for missing or malformed ids', async () => {
    const { staff } = await setUp();
    for (const id of ['00000000-0000-0000-0000-000000000000', 'abc']) {
      const reply = await staff('PATCH', `/staff/appointments/${id}`, { status: 'booked', date: MONDAY, time: '09:00' });
      expect(reply.status).toBe(404);
    }
  });

  it('summarises today, the week, doctors, inbox and stranded bookings', async () => {
    const { staff, list } = await setUp();
    const [amy] = (await list('?q=amy')).body.data;
    await staff('PATCH', `/staff/appointments/${amy.id}`, { status: 'cancelled', date: MONDAY, time: '09:00' });
    await h.call('POST', '/feedback', { body: { name: 'n', rating: 3, message: 'm', mayPublish: false } });
    const { data } = (await staff('GET', '/staff/summary')).body;
    expect(data.today).toEqual({ total: 2, booked: 1, confirmed: 0, completed: 0, cancelled: 1, no_show: 0 });
    expect(data.next7Days).toHaveLength(7);
    expect(data.next7Days.slice(0, 2)).toEqual([{ date: MONDAY, count: 1 }, { date: TUESDAY, count: 1 }]);
    expect(data.byDoctorToday).toEqual([{ slug: 'asha', name: 'Dr. asha', count: 1 }]);
    expect(data.newMessages).toEqual({ enquiries: 0, applications: 0, feedback: 1 });
    expect(data.needsCall).toBe(0);
  });
});
