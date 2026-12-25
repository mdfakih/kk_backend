import { describe, expect, it } from 'vitest';
import { deskBooking } from '../helpers/desk.js';
import { MONDAY, TUESDAY } from '../helpers/fixtures.js';
import { useHarness } from '../helpers/setup.js';

const h = useHarness();
const at = (date: string, time: string) => ({ date, time });
const MISSING = '00000000-0000-0000-0000-000000000000';

async function setUp() {
  const staff = await h.signIn();
  const made = await staff('POST', '/staff/appointments', deskBooking({ email: 'a@example.org', age: 30 }));
  const id = made.body.data.id as string;
  const move = (to: { date: string; time: string }, from = at(MONDAY, '10:00'), extra = {}) =>
    staff('POST', `/staff/appointments/${id}/move`, { ...to, from, ...extra });
  const details = (body: object) => staff('PATCH', `/staff/appointments/${id}/details`, body);
  const mark = (status: string) => staff('PATCH', `/staff/appointments/${id}`, { status, ...at(MONDAY, '10:00') });
  return { staff, id, move, details, mark };
}

describe('moving', () => {
  it('moves to a free time and confirms', async () => {
    const { move } = await setUp();
    const reply = await move(at(TUESDAY, '10:15'));
    expect(reply.status).toBe(200);
    expect(reply.body.data).toMatchObject({ date: TUESDAY, time: '10:15', status: 'confirmed', arranged: false });
  });

  it('recomputes arranged from the new time', async () => {
    const { move } = await setUp();
    expect((await move(at(TUESDAY, '14:00'))).body.error.code).toBe('SLOT_UNAVAILABLE');
    const out = await move(at(TUESDAY, '14:00'), at(MONDAY, '10:00'), { outsideHours: true });
    expect(out.body.data.arranged).toBe(true);
    const back = await move(at(TUESDAY, '10:00'), at(TUESDAY, '14:00'), { outsideHours: true });
    expect(back.body.data.arranged).toBe(false);
  });

  it('answers STALE when the screen is behind, also for two moves at once', async () => {
    const { move } = await setUp();
    expect((await move(at(TUESDAY, '10:00'), at(MONDAY, '10:15'))).body.error.code).toBe('STALE');
    const pair = await Promise.all([move(at(TUESDAY, '10:00')), move(at(TUESDAY, '10:15'))]);
    expect(pair.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(pair.find((r) => r.status === 409)!.body.error.code).toBe('STALE');
  });

  it('works for a patient who is late, but not into the past', async () => {
    const { move } = await setUp();
    h.setNow(`${MONDAY}T12:00:00+05:30`);
    expect((await move(at(MONDAY, '10:30'))).body.error.code).toBe('SLOT_UNAVAILABLE');
    expect((await move(at(MONDAY, '18:00'))).status).toBe(200);
  });

  it('leaves the row alone when the slot is taken, on leave or the doctor hidden', async () => {
    const { staff, move } = await setUp();
    await staff('POST', '/staff/appointments', deskBooking({ time: '10:15' }));
    expect((await move(at(MONDAY, '10:15'))).body.error.code).toBe('SLOT_TAKEN');
    await staff('POST', '/staff/doctors/asha/leave', { from: TUESDAY, to: TUESDAY });
    const away = await move(at(TUESDAY, '10:00'), at(MONDAY, '10:00'), { outsideHours: true });
    expect(away.body.error.code).toBe('SLOT_UNAVAILABLE');
    await staff('PATCH', '/staff/doctors/asha', { active: false });
    expect((await move(at(MONDAY, '10:30'))).body.error.code).toBe('SLOT_UNAVAILABLE');
    const list = (await staff('GET', '/staff/appointments')).body.data;
    expect(list.map((r: any) => r.time)).toEqual(['10:00', '10:15']);
  });

  it.each(['cancelled', 'completed', 'no_show'])('refuses a %s row', async (status) => {
    const { move, mark } = await setUp();
    await mark(status);
    expect((await move(at(TUESDAY, '10:00'))).body.error.code).toBe('NOT_CHANGEABLE');
  });

  it('answers NOT_FOUND and validates the body', async () => {
    const { staff, move } = await setUp();
    for (const id of [MISSING, 'abc']) {
      const body = { ...at(TUESDAY, '10:00'), from: at(MONDAY, '10:00') };
      expect((await staff('POST', `/staff/appointments/${id}/move`, body)).status).toBe(404);
    }
    expect((await move(at(TUESDAY, '10:05'))).status).toBe(400);
    expect((await move(at(TUESDAY, '10:00'), { date: MONDAY } as never)).status).toBe(400);
  });

  it('lets a moved booking of a doctor who went call-only drop off the call list', async () => {
    const { staff, move } = await setUp();
    await staff('PATCH', '/staff/doctors/asha', { bookingMode: 'call' });
    expect((await move(at(TUESDAY, '10:00'))).body.data.needsCall).toBe(false);
  });
});

describe('correcting details', () => {
  it('changes only what is sent and empties the optional ones with null', async () => {
    const { details } = await setUp();
    const first = await details({ patientName: ' New Name ', phone: '+91 90000 00001', note: 'bring reports' });
    expect(first.body.data).toMatchObject({
      patientName: 'New Name', phone: '9000000001', note: 'bring reports', email: 'a@example.org', age: 30,
    });
    const emptied = await details({ email: null, age: null, note: '', gender: null, reason: null });
    expect(emptied.body.data).toMatchObject({
      patientName: 'New Name', email: null, age: null, note: null, gender: null, reason: null,
    });
  });

  it.each([
    {}, { unknown: 1 }, { patientName: null }, { phone: null }, { patientName: '' }, { phone: '12' },
    { email: 'nope' }, { age: 121 }, { gender: 'x' }, { reason: 'x'.repeat(501) },
  ])('refuses %j', async (body) => {
    const { details } = await setUp();
    expect((await details(body)).status).toBe(400);
  });

  it('works on finished rows but not cancelled or missing ones', async () => {
    const { staff, details, mark } = await setUp();
    await mark('completed');
    expect((await details({ age: 31 })).status).toBe(200);
    await mark('confirmed');
    await mark('cancelled');
    expect((await details({ age: 32 })).body.error.code).toBe('NOT_CHANGEABLE');
    const missing = await staff('PATCH', `/staff/appointments/${MISSING}/details`, { age: 1 });
    expect(missing.status).toBe(404);
  });
});
