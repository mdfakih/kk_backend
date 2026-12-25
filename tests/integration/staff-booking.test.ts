import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { appointments } from '../../src/db/schema.js';
import { deskBooking } from '../helpers/desk.js';
import { MONDAY, SUNDAY, TUESDAY } from '../helpers/fixtures.js';
import { booking } from '../helpers/harness.js';
import { useHarness } from '../helpers/setup.js';

const h = useHarness();
const rows = () => h.db.select().from(appointments);

async function desk() {
  const staff = await h.signIn();
  const create = (overrides = {}) => staff('POST', '/staff/appointments', deskBooking(overrides));
  const code = async (overrides = {}) => (await create(overrides)).body.error?.code ?? 'OK';
  return { staff, create, code };
}

describe('desk booking', () => {
  it('stores a confirmed booking and returns the full row', async () => {
    const { create } = await desk();
    const reply = await create({ source: 'walk_in', note: ' wheelchair ', age: 70, outsideHours: true });
    expect(reply.status).toBe(201);
    expect(reply.body.data).toMatchObject({
      id: expect.any(String), status: 'confirmed', source: 'walk_in', place: null, note: 'wheelchair',
      arranged: false, needsCall: false, age: 70, language: 'en', phone: '9876543210',
    });
  });

  it('allows the running slot but not a finished one, and 90 days but not 91', async () => {
    const { code } = await desk();
    h.setNow(`${MONDAY}T10:14:00+05:30`);
    expect(await code({ time: '10:00' })).toBe('OK');
    h.setNow(`${MONDAY}T10:30:00+05:30`);
    expect(await code({ time: '10:15' })).toBe('SLOT_UNAVAILABLE');
    expect(await code({ date: '2026-12-26', outsideHours: true })).toBe('SLOT_UNAVAILABLE');
    expect(await code({ date: '2027-03-27' })).toBe('OK');
    expect(await code({ date: '2027-03-29' })).toBe('SLOT_UNAVAILABLE');
  });

  it('needs outsideHours for other times and marks them arranged', async () => {
    const { create, code } = await desk();
    expect(await code({ time: '12:00' })).toBe('SLOT_UNAVAILABLE');
    expect(await code({ time: '12:00', outsideHours: false })).toBe('SLOT_UNAVAILABLE');
    const extra = await create({ time: '12:00', outsideHours: true });
    expect(extra.body.data).toMatchObject({ arranged: true, needsCall: false });
    const sunday = await create({ date: SUNDAY, outsideHours: true });
    expect(sunday.body.data.arranged).toBe(true);
  });

  it('books an on-call doctor outside hours without flagging the row', async () => {
    const { create } = await desk();
    const reply = await create({ doctorSlug: 'call-only', outsideHours: true });
    expect(reply.body.data).toMatchObject({ arranged: true, needsCall: false });
  });

  it('books a call-only doctor inside the published hours without flagging the row', async () => {
    const { staff, create } = await desk();
    await staff('PATCH', '/staff/doctors/asha', { bookingMode: 'call' });
    const reply = await create();
    expect(reply.body.data).toMatchObject({ arranged: false, needsCall: false });
    await staff('PUT', '/staff/doctors/asha/sessions', { sessions: [] });
    const [row] = (await staff('GET', '/staff/appointments')).body.data;
    expect(row.needsCall).toBe(true);
  });

  it('never books leave or a hidden doctor, with or without the flag', async () => {
    const { staff, code } = await desk();
    await staff('POST', '/staff/doctors/asha/leave', { from: MONDAY, to: MONDAY, start: '10:00', end: '10:30' });
    await staff('PATCH', '/staff/doctors/bina', { active: false });
    for (const outsideHours of [false, true]) {
      expect(await code({ outsideHours })).toBe('SLOT_UNAVAILABLE');
      expect(await code({ doctorSlug: 'bina', time: '09:00', outsideHours })).toBe('SLOT_UNAVAILABLE');
    }
    expect(await code({ time: '10:30' })).toBe('OK');
    expect(await code({ doctorSlug: 'ghost' })).toBe('NOT_FOUND');
    expect(await rows()).toHaveLength(1);
  });

  it('keeps one patient per slot, also when two desks press at once', async () => {
    const { create } = await desk();
    const replies = await Promise.all([create({ phone: '9000000001' }), create({ phone: '9000000002' })]);
    expect(replies.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(replies.find((r) => r.status === 409)!.body.error.code).toBe('SLOT_TAKEN');
    const outside = await create({ time: '12:00', outsideHours: true });
    expect(outside.status).toBe(201);
    expect((await create({ time: '12:00', outsideHours: true })).body.error.code).toBe('SLOT_TAKEN');
  });

  it('has no phone cap', async () => {
    const { code } = await desk();
    for (const time of ['10:00', '10:15', '10:30', '10:45']) expect(await code({ time })).toBe('OK');
  });

  it('treats a repeated requestId like the public booking does', async () => {
    const { create } = await desk();
    const requestId = randomUUID();
    const first = await create({ requestId });
    const again = await create({ requestId });
    expect(again.status).toBe(200);
    expect(again.body.data.id).toBe(first.body.data.id);
    expect((await create({ requestId, phone: '9000000009' })).body.error.code).toBe('STALE');
    const both = randomUUID();
    const pair = await Promise.all([
      create({ requestId: both, time: '10:15' }), create({ requestId: both, time: '10:15' }),
    ]);
    expect(pair.map((r) => r.status).sort()).toEqual([200, 201]);
    expect(await rows()).toHaveLength(2);
  });

  it.each([
    ['source', { source: 'web' }], ['source', { source: undefined }], ['time', { time: '10:05' }],
    ['phone', { phone: '123' }], ['patientName', { patientName: '  ' }], ['note', { note: 'x'.repeat(121) }],
    ['outsideHours', { outsideHours: 'yes' }], ['requestId', { requestId: 'abc' }], ['language', { language: 'fr' }],
  ])('validates %s', async (field, overrides) => {
    const { create } = await desk();
    const reply = await create(overrides);
    expect(reply.status).toBe(400);
    expect(Object.keys(reply.body.error.fields)).toEqual([field]);
  });
});

describe('desk availability', () => {
  const path = (slug: string, query = '') => `/staff/doctors/${slug}/availability${query}`;

  it('has no lead time, keeps the running slot and marks taken ones', async () => {
    const { staff, create } = await desk();
    await create({ time: '10:30' });
    h.setNow(`${MONDAY}T10:20:00+05:30`);
    const { data } = (await staff('GET', path('asha', '?days=1'))).body;
    expect(data[0].slots.slice(0, 3)).toEqual([
      { time: '10:15', available: true }, { time: '10:30', available: false }, { time: '10:45', available: true },
    ]);
  });

  it('reaches 90 days and includes a call-only doctor with sessions', async () => {
    const { staff } = await desk();
    await staff('PATCH', '/staff/doctors/asha', { bookingMode: 'call' });
    const far = (await staff('GET', path('asha', '?from=2027-03-27&days=3'))).body.data;
    expect(far.map((day: any) => day.status)).toEqual(['open', 'closed', 'closed']);
    const open = await h.call('GET', '/doctors/asha/availability?days=1');
    expect(open.body.data[0].status).toBe('closed');
  });

  it('shows leave, nothing for a hidden doctor, and 404 for an unknown one', async () => {
    const { staff } = await desk();
    await staff('POST', '/staff/doctors/asha/leave', { from: TUESDAY, to: TUESDAY });
    const days = (await staff('GET', path('asha', `?from=${TUESDAY}&days=1`))).body.data;
    expect(days[0]).toMatchObject({ status: 'leave', slots: [] });
    await staff('PATCH', '/staff/doctors/bina', { active: false });
    const hidden = (await staff('GET', path('bina'))).body.data;
    expect(hidden).toHaveLength(14);
    expect(hidden.every((day: any) => day.slots.length === 0)).toBe(true);
    expect((await staff('GET', path('ghost'))).status).toBe(404);
    expect((await staff('GET', path('asha', '?days=32'))).status).toBe(400);
  });
});

describe('arranged appointments', () => {
  it('ignore hours and mode but not leave or a hidden doctor', async () => {
    const { staff, create } = await desk();
    await create({ time: '12:00', outsideHours: true });
    const flagged = async () => (await staff('GET', '/staff/summary')).body.data.needsCall as number;
    await staff('PUT', '/staff/doctors/asha/sessions', { sessions: [] });
    await staff('PATCH', '/staff/doctors/asha', { bookingMode: 'call' });
    expect(await flagged()).toBe(0);
    await staff('PATCH', '/staff/doctors/asha', { active: false });
    expect(await flagged()).toBe(1);
    await staff('PATCH', '/staff/doctors/asha', { active: true });
    await staff('POST', '/staff/doctors/asha/leave', { from: MONDAY, to: MONDAY });
    expect(await flagged()).toBe(1);
  });

  it('stop being arranged when the patient moves them online', async () => {
    const { create } = await desk();
    const made = await create({ time: '12:00', outsideHours: true });
    const moved = await h.call('POST', '/appointments/reschedule', {
      body: { reference: made.body.data.reference, phone: '9876543210', date: TUESDAY, time: '10:00' },
    });
    expect(moved.status).toBe(200);
    expect((await rows())[0]).toMatchObject({ arranged: false, status: 'booked' });
  });

  it('keeps the public booking flag-free even when the body asks for it', async () => {
    await h.call('POST', '/appointments', { body: booking({ arranged: true, note: 'x' }) });
    expect((await rows())[0]).toMatchObject({ arranged: false, note: null });
  });
});
