import { describe, expect, it } from 'vitest';
import { buildDay, fitsSchedule, isBookable, isOnLeave, sessionSlots, type Schedule } from '../../src/lib/slots.js';
import { addDays, isoWeekday, isValidDate, isValidTime, localNow, toEpochMs } from '../../src/lib/time.js';

const MONDAY = '2026-12-28';
const schedule: Schedule = {
  sessions: [
    { weekday: 1, start: '18:00', end: '18:30' },
    { weekday: 1, start: '10:00', end: '10:45' },
  ],
  leaves: [],
};
const at = (time: string, date = MONDAY) => new Date(`${date}T${time}:00+05:30`);
const block = (start: string | null, end: string | null) => ({ from: MONDAY, to: MONDAY, start, end });

describe('India time', () => {
  it('rolls the date over at 18:30 UTC, not at UTC midnight', () => {
    expect(localNow(new Date('2026-12-28T18:29:00Z'))).toEqual({ date: MONDAY, time: '23:59' });
    expect(localNow(new Date('2026-12-28T18:30:00Z'))).toEqual({ date: '2026-12-29', time: '00:00' });
  });

  it('converts local times to instants', () => {
    expect(toEpochMs(MONDAY, '00:00')).toBe(Date.parse('2026-12-27T18:30:00Z'));
  });

  it('adds days across a year and numbers weekdays the ISO way', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(isoWeekday(MONDAY)).toBe(1);
    expect(isoWeekday('2027-01-03')).toBe(7);
  });

  it('rejects impossible dates and times', () => {
    expect(['2026-02-30', '2026-13-01', '1-1-1', ''].map(isValidDate)).toEqual([false, false, false, false]);
    expect(['24:00', '9:00', '10:60'].map(isValidTime)).toEqual([false, false, false]);
    expect(isValidDate('2028-02-29')).toBe(true);
  });
});

describe('slot generation', () => {
  it('cuts two sessions a day into ordered 15 minute slots', () => {
    expect(sessionSlots(schedule.sessions, 1)).toEqual(['10:00', '10:15', '10:30', '18:00', '18:15']);
    expect(sessionSlots(schedule.sessions, 2)).toEqual([]);
  });

  it('omits slots closer than 30 minutes', () => {
    const day = buildDay(schedule, MONDAY, new Set(), at('09:45'));
    expect(day.slots.map((slot) => slot.time)).toEqual(['10:15', '10:30', '18:00', '18:15']);
    expect(isBookable(schedule, MONDAY, '10:15', at('09:45'))).toBe(true);
    expect(isBookable(schedule, MONDAY, '10:15', at('09:46'))).toBe(false);
  });

  it('stops 30 days ahead', () => {
    expect(isBookable(schedule, '2027-01-25', '10:00', at('08:00'))).toBe(true);
    expect(isBookable(schedule, '2027-02-01', '10:00', at('08:00'))).toBe(false);
  });

  it('reports open, full and closed days', () => {
    const all = new Set(sessionSlots(schedule.sessions, 1));
    expect(buildDay(schedule, MONDAY, new Set(['10:00']), at('08:00')).status).toBe('open');
    expect(buildDay(schedule, MONDAY, all, at('08:00')).status).toBe('full');
    expect(buildDay(schedule, MONDAY, new Set(), at('23:00'))).toMatchObject({ status: 'closed', slots: [] });
    expect(buildDay(schedule, '2026-12-29', new Set(), at('08:00')).status).toBe('closed');
  });

  it('hides a whole day of leave', () => {
    const away = { ...schedule, leaves: [block(null, null)] };
    expect(buildDay(away, MONDAY, new Set(), at('08:00'))).toMatchObject({ status: 'leave', slots: [] });
    expect(fitsSchedule(away, MONDAY, '10:00')).toBe(false);
  });

  it('hides only the slots a partial leave overlaps', () => {
    const away = { ...schedule, leaves: [block('10:20', '18:00')] };
    const day = buildDay(away, MONDAY, new Set(), at('08:00'));
    expect(day.slots.map((slot) => slot.time)).toEqual(['10:00', '18:00', '18:15']);
    expect(isOnLeave(away.leaves, '2026-12-29', '10:30')).toBe(false);
  });
});
