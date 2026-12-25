import { describe, expect, it } from 'vitest';
import { appointments } from '../../src/db/schema.js';
import { MONDAY, TUESDAY } from '../helpers/fixtures.js';
import { booking } from '../helpers/harness.js';
import { useHarness } from '../helpers/setup.js';

const h = useHarness();
const phone = '9876543210';
const book = async (overrides = {}) =>
  (await h.call('POST', '/appointments', { body: booking(overrides) })).body.data.reference as string;
const act = (action: string, body: Record<string, unknown>) =>
  h.call('POST', `/appointments/${action}`, { body: { phone, ...body } });

describe('lookup', () => {
  it('finds by reference and phone in any common spelling', async () => {
    const reference = await book();
    const reply = await act('lookup', { reference: ` ${reference.toLowerCase()} `, phone: '098765 43210' });
    expect(reply.body.data).toMatchObject({ reference, canChange: true, needsCall: false });
  });

  it('answers identically for a wrong reference and a wrong phone', async () => {
    const reference = await book();
    const wrongPhone = await act('lookup', { reference, phone: '9000000000' });
    const wrongReference = await act('lookup', { reference: 'KK-ZZZZZZ' });
    expect(wrongPhone.status).toBe(404);
    expect(wrongPhone.body).toEqual(wrongReference.body);
  });
});

describe('cancel', () => {
  it('frees the slot and cannot be repeated', async () => {
    const reference = await book();
    const reply = await act('cancel', { reference });
    expect(reply.body.data).toMatchObject({ status: 'cancelled', canChange: false });
    expect((await act('cancel', { reference })).body.error.code).toBe('NOT_CHANGEABLE');
    expect((await h.call('POST', '/appointments', { body: booking({ phone: '9000000000' }) })).status).toBe(201);
  });

  it('refuses once the appointment has started', async () => {
    const reference = await book();
    h.setNow(`${MONDAY}T10:00:00+05:30`);
    expect((await act('cancel', { reference })).status).toBe(409);
    expect((await act('lookup', { reference })).body.data.canChange).toBe(false);
  });
});

describe('reschedule', () => {
  it('moves the booking, keeps the reference and returns to booked', async () => {
    const reference = await book();
    await h.db.update(appointments).set({ status: 'confirmed' });
    const reply = await act('reschedule', { reference, date: TUESDAY, time: '10:15' });
    expect(reply.body.data).toMatchObject({ reference, date: TUESDAY, time: '10:15', status: 'booked' });
    expect((await h.call('POST', '/appointments', { body: booking() })).status).toBe(201);
  });

  it('keeps the old slot when the new one is taken or unavailable', async () => {
    const reference = await book();
    await book({ time: '10:15', phone: '9000000000' });
    const taken = await act('reschedule', { reference, date: MONDAY, time: '10:15' });
    expect(taken.body.error.code).toBe('SLOT_TAKEN');
    const closed = await act('reschedule', { reference, date: MONDAY, time: '13:00' });
    expect(closed.body.error.code).toBe('SLOT_UNAVAILABLE');
    expect((await act('lookup', { reference })).body.data).toMatchObject({ time: '10:00', status: 'booked' });
  });

  it('never revives a booking cancelled at the same moment', async () => {
    const reference = await book();
    const [cancelled] = await Promise.all([
      act('cancel', { reference }),
      act('reschedule', { reference, date: TUESDAY, time: '10:00' }),
    ]);
    expect(cancelled.status).toBe(200);
    expect((await act('lookup', { reference })).body.data.status).toBe('cancelled');
    const late = await act('reschedule', { reference, date: TUESDAY, time: '10:15' });
    expect(late.body.error.code).toBe('NOT_CHANGEABLE');
  });

  it('is unavailable when the doctor stopped taking bookings', async () => {
    const reference = await book();
    const staff = await h.signIn();
    await staff('PATCH', '/staff/doctors/asha', { active: false });
    const reply = await act('reschedule', { reference, date: TUESDAY, time: '10:00' });
    expect(reply.body.error.code).toBe('SLOT_UNAVAILABLE');
    expect((await act('lookup', { reference })).body.data.needsCall).toBe(true);
  });
});
