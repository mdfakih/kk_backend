import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { appointments } from '../../src/db/schema.js';
import { book } from '../../src/modules/appointments/booking.js';
import { bookingSchema } from '../../src/modules/appointments/schema.js';
import { MONDAY, START, TUESDAY } from '../helpers/fixtures.js';
import { booking } from '../helpers/harness.js';
import { useHarness } from '../helpers/setup.js';

const h = useHarness();
const post = (overrides = {}) => h.call('POST', '/appointments', { body: booking(overrides) });
const rows = () => h.db.select().from(appointments);

describe('booking', () => {
  it('returns the public view only', async () => {
    const reply = await post({ phone: '+91 98765-43210', patientName: '  आशा 🙂 O\'Neil; -- ', reason: '' });
    expect(reply.status).toBe(201);
    expect(reply.body.data).toEqual({
      reference: expect.stringMatching(/^KK-[2-9A-HJKMNP-Z]{6}$/), status: 'booked', date: MONDAY,
      time: '10:00', patientName: 'आशा 🙂 O\'Neil; --', visitType: 'new',
      doctor: { slug: 'asha', name: 'Dr. asha', title: 'Consultant' }, canChange: true, needsCall: false,
    });
    expect((await rows())[0]).toMatchObject({ phone: '9876543210', reason: null });
  });

  it('gives exactly one 201 and one SLOT_TAKEN for the same slot at once', async () => {
    const replies = await Promise.all([post({ phone: '9000000001' }), post({ phone: '9000000002' })]);
    expect(replies.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(replies.find((r) => r.status === 409)!.body.error.code).toBe('SLOT_TAKEN');
    expect(await rows()).toHaveLength(1);
  });

  it('returns the original for a repeated requestId, before slot and cap rules', async () => {
    const requestId = randomUUID();
    const first = await post({ requestId });
    for (const time of ['10:15', '10:30']) await post({ time });
    const again = await post({ requestId });
    expect(again.status).toBe(200);
    expect(again.body.data.reference).toBe(first.body.data.reference);
    h.setNow(`${MONDAY}T12:00:00+05:30`);
    expect((await post({ requestId })).status).toBe(200);
    expect(await rows()).toHaveLength(3);
  });

  it('does not pass off the first booking as a new one when a repeat has another phone or doctor', async () => {
    const requestId = randomUUID();
    await post({ requestId });
    for (const change of [{ phone: '9000000009' }, { doctorSlug: 'bina', time: '09:00' }]) {
      const reply = await post({ requestId, ...change });
      expect(reply.status).toBe(409);
      expect(reply.body.error.code).toBe('STALE');
    }
    expect(await rows()).toHaveLength(1);
  });

  it('treats simultaneous retries as one booking, even at the phone cap', async () => {
    await post({ time: '10:15' });
    await post({ time: '10:30' });
    const body = booking();
    const replies = await Promise.all([
      h.call('POST', '/appointments', { body }),
      h.call('POST', '/appointments', { body }),
    ]);
    expect(replies.map((r) => r.status).sort()).toEqual([200, 201]);
    expect(replies[0]!.body.data.reference).toBe(replies[1]!.body.data.reference);
  });

  it('allows at most 3 upcoming bookings per phone, also when sent together', async () => {
    const times = ['10:00', '10:15', '10:30', '10:45', '18:00'];
    const replies = await Promise.all(times.map((time) => post({ time })));
    expect(replies.filter((r) => r.status === 201)).toHaveLength(3);
    for (const reply of replies.filter((r) => r.status !== 201)) {
      expect(reply.status).toBe(429);
      expect(reply.body.error.code).toBe('TOO_MANY_BOOKINGS');
    }
    h.setNow(`${MONDAY}T20:00:00+05:30`);
    expect((await post({ date: TUESDAY })).status).toBe(201);
  });

  it('retries when a reference collides', async () => {
    const input = (time: string) => bookingSchema.parse(booking({ time }));
    const references = ['KK-SAME22', 'KK-SAME22', 'KK-OTHER2'];
    const next = () => references.shift()!;
    await book(h.db, input('10:00'), new Date(START), next);
    const second = await book(h.db, input('10:15'), new Date(START), next);
    expect(second.record.appointment.reference).toBe('KK-OTHER2');
    await expect(book(h.db, input('10:30'), new Date(START), () => 'KK-SAME22')).rejects.toThrow();
  });

  it.each([
    ['a call-only doctor', { doctorSlug: 'call-only' }],
    ['a time outside sessions', { time: '12:00' }],
    ['an unaligned time', { time: '10:05' }],
    ['a past date', { date: '2026-12-21' }],
    ['more than 30 days ahead', { date: '2027-02-01' }],
  ])('refuses %s as SLOT_UNAVAILABLE', async (_label, overrides) => {
    const reply = await post(overrides);
    expect(reply.status).toBe(409);
    expect(reply.body.error.code).toBe('SLOT_UNAVAILABLE');
  });

  it('enforces the 30 minute lead time', async () => {
    h.setNow(`${MONDAY}T09:30:00+05:30`);
    expect((await post()).status).toBe(201);
    h.setNow(`${MONDAY}T09:46:00+05:30`);
    expect((await post({ time: '10:15' })).status).toBe(409);
  });

  it('answers NOT_FOUND for an unknown doctor', async () => {
    expect((await post({ doctorSlug: "x' OR 1=1" })).status).toBe(404);
  });

  it('refuses a filled honeypot with VALIDATION and stores nothing', async () => {
    const reply = await post({ kk_hp: 'http://spam' });
    expect(reply.status).toBe(400);
    expect(reply.body.error.code).toBe('VALIDATION');
    expect(await rows()).toHaveLength(0);
    expect((await post({ kk_hp: undefined })).status).toBe(201);
  });

  it('reports field codes', async () => {
    const reply = await post({
      requestId: 'nope', patientName: 'a'.repeat(81), phone: '123', age: 121, email: 'bad',
      consent: false, visitType: undefined, doctorSlug: '   ',
    });
    expect(reply.status).toBe(400);
    expect(reply.body.error.fields).toEqual({
      requestId: 'invalid', patientName: 'too_long', phone: 'invalid', age: 'out_of_range',
      email: 'invalid', consent: 'required', visitType: 'required', doctorSlug: 'required',
    });
    expect((await post({ patientName: 'a\u0000b' })).status).toBe(400);
    expect((await h.call('POST', '/appointments', { body: 'null' })).status).toBe(400);
  });
});

describe('patient names', () => {
  const named = (patientName: string) => post({ patientName });

  it('refuses links and line breaks, because the desk sends the name on to the patient', async () => {
    for (const bad of ['Pay at http://evil.example', 'Asha\nPay now', 'x//evil.example', 'a@evil.example', '<b>Asha</b>']) {
      const reply = await named(bad);
      expect(reply.status, bad).toBe(400);
      expect(reply.body.error.fields).toEqual({ patientName: 'invalid' });
    }
  });

  it('accepts the ways people here write names', async () => {
    for (const [index, good] of ['Mohd.Asif Shaikh', 'Asha W/o Ramesh', 'Joseph D’Souza-Patil', 'आशा क्‍षीरसागर', 'محمد عارف', 'Baby 2 (Asha)'].entries()) {
      const reply = await post({ patientName: good, phone: `98765432${10 + index}`, time: ['10:00', '10:15', '10:30', '10:45', '18:00', '18:15'][index] });
      expect(reply.body.data?.patientName, good).toBe(good);
    }
  });
});
