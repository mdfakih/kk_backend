import { describe, expect, it } from 'vitest';
import { appointments } from '../../src/db/schema.js';
import { MONDAY } from '../helpers/fixtures.js';
import { booking } from '../helpers/harness.js';
import { useHarness } from '../helpers/setup.js';

const h = useHarness();
const book = (overrides = {}) => h.call('POST', '/appointments', { body: booking(overrides) });
const rows = () => h.db.select().from(appointments);
const HIDDEN = ['note', 'source', 'place', 'arranged', 'agreedByCall'];

describe('booking source', () => {
  it.each([
    [{}, 'web', null],
    [{ source: 'qr', place: 'opd-gate' }, 'qr', 'opd-gate'],
    [{ source: 'qr' }, 'qr', null],
    [{ source: 'web', place: 'opd-gate' }, 'web', null],
    [{ source: 'phone' }, 'web', null],
    [{ source: 7, place: 'x' }, 'web', null],
    [{ source: null, place: null }, 'web', null],
    [{ source: 'qr', place: 'Bad Place!' }, 'qr', null],
    [{ source: 'qr', place: 'x'.repeat(41) }, 'qr', null],
    [{ source: 'qr', place: '' }, 'qr', null],
    [{ source: 'qr', place: ['a'] }, 'qr', null],
    [{ source: 'qr', place: "a'; drop table" }, 'qr', null],
  ])('takes %j and never refuses', async (extra, source, place) => {
    expect((await book(extra)).status).toBe(201);
    expect((await rows())[0]).toMatchObject({ source, place });
  });

  it('never appears in a public answer', async () => {
    const made = await book({ source: 'qr', place: 'ward-2' });
    const identity = { reference: made.body.data.reference, phone: '9876543210' };
    const staff = await h.signIn();
    const [row] = (await staff('GET', '/staff/appointments')).body.data;
    await staff('PATCH', `/staff/appointments/${row.id}/details`, { note: 'private-note' });
    const replies = [
      made,
      await h.call('POST', '/appointments/lookup', { body: identity }),
      await h.call('POST', '/appointments/reschedule', { body: { ...identity, date: MONDAY, time: '10:15' } }),
      await h.call('POST', '/appointments/cancel', { body: identity }),
    ];
    for (const reply of replies) {
      for (const key of HIDDEN) expect(reply.body.data).not.toHaveProperty(key);
      expect(JSON.stringify(reply.body)).not.toContain('private-note');
    }
  });
});

describe('posters', () => {
  it('counts qr bookings per place over 90 days, busiest first', async () => {
    h.setNow('2026-09-01T08:00:00+05:30');
    await book({ source: 'qr', place: 'old', date: '2026-09-07', phone: '9000000000' });
    h.setNow(`${MONDAY}T08:00:00+05:30`);
    await book({ source: 'qr', place: 'gate', phone: '9000000001' });
    await book({ source: 'qr', time: '10:15', phone: '9000000002' });
    h.setNow(`${MONDAY}T09:00:00+05:30`);
    await book({ source: 'qr', place: 'gate', time: '10:30', phone: '9000000003' });
    await book({ source: 'web', time: '10:45', phone: '9000000004' });
    const staff = await h.signIn();
    expect((await staff('GET', '/staff/posters')).body.data).toEqual([
      { place: 'gate', bookings: 2, lastBookedAt: '2026-12-28T03:30:00.000Z' },
      { place: null, bookings: 1, lastBookedAt: '2026-12-28T02:30:00.000Z' },
    ]);
  });

  it('is empty without qr bookings', async () => {
    const staff = await h.signIn();
    expect((await staff('GET', '/staff/posters')).body.data).toEqual([]);
  });
});
