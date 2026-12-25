import { addDays, fromMinutes, isoWeekday, localNow, toEpochMs, toMinutes } from './time.js';

export const SLOT_MINUTES = 15;
export const LEAD_MINUTES = 30;
export const WINDOW_DAYS = 30;
export const DESK_WINDOW_DAYS = 90;

export type Session = { weekday: number; start: string; end: string };
export type LeaveBlock = { from: string; to: string; start: string | null; end: string | null };
export type Schedule = { sessions: readonly Session[]; leaves: readonly LeaveBlock[] };
export type DayAvailability = {
  date: string;
  weekday: number;
  status: 'open' | 'full' | 'closed' | 'leave';
  slots: { time: string; available: boolean }[];
};

export function sessionSlots(sessions: readonly Session[], weekday: number): string[] {
  const times = sessions
    .filter((session) => session.weekday === weekday)
    .flatMap((session) => {
      const start = toMinutes(session.start);
      const count = Math.max(0, Math.floor((toMinutes(session.end) - start) / SLOT_MINUTES));
      return Array.from({ length: count }, (_, i) => fromMinutes(start + i * SLOT_MINUTES));
    });
  return [...new Set(times)].sort();
}

export function isOnLeave(leaves: readonly LeaveBlock[], date: string, time: string): boolean {
  const start = toMinutes(time);
  return leaves.some((leave) => {
    if (date < leave.from || date > leave.to) return false;
    if (leave.start === null || leave.end === null) return true;
    return start < toMinutes(leave.end) && start + SLOT_MINUTES > toMinutes(leave.start);
  });
}

/** Whether a time is still part of the doctor's working pattern, ignoring the clock. */
export function fitsSchedule(schedule: Schedule, date: string, time: string): boolean {
  return (
    sessionSlots(schedule.sessions, isoWeekday(date)).includes(time) &&
    !isOnLeave(schedule.leaves, date, time)
  );
}

function withinBookingTimes(date: string, time: string, now: Date): boolean {
  const lastDate = addDays(localNow(now).date, WINDOW_DAYS);
  return date <= lastDate && toEpochMs(date, time) >= now.getTime() + LEAD_MINUTES * 60_000;
}

/** The desk has no lead time: a slot can be given out until it has ended. */
export function withinDeskTimes(date: string, time: string, now: Date): boolean {
  const lastDate = addDays(localNow(now).date, DESK_WINDOW_DAYS);
  return date <= lastDate && toEpochMs(date, time) + SLOT_MINUTES * 60_000 > now.getTime();
}

export function isBookable(schedule: Schedule, date: string, time: string, now: Date): boolean {
  return fitsSchedule(schedule, date, time) && withinBookingTimes(date, time, now);
}

export function buildDay(
  schedule: Schedule,
  date: string,
  taken: ReadonlySet<string>,
  now: Date,
  within: (date: string, time: string, now: Date) => boolean = withinBookingTimes,
): DayAvailability {
  const weekday = isoWeekday(date);
  const empty = (status: 'closed' | 'leave'): DayAvailability => ({ date, weekday, status, slots: [] });

  const planned = sessionSlots(schedule.sessions, weekday);
  if (planned.length === 0) return empty('closed');
  const working = planned.filter((time) => !isOnLeave(schedule.leaves, date, time));
  if (working.length === 0) return empty('leave');
  const slots = working
    .filter((time) => within(date, time, now))
    .map((time) => ({ time, available: !taken.has(time) }));
  if (slots.length === 0) return empty('closed');
  const status = slots.some((slot) => slot.available) ? 'open' : 'full';
  return { date, weekday, status, slots };
}
