import { AppError } from '../../lib/errors.js';
import { isOnLeave, sessionSlots, withinDeskTimes } from '../../lib/slots.js';
import { isoWeekday } from '../../lib/time.js';
import type { DoctorSchedule } from '../directory/repository.js';

export type Chosen = { date: string; time: string; outsideHours?: boolean | undefined };

/**
 * The desk's rules for putting somebody at a time. Whether the slot is free is left to the
 * unique index, which cannot be raced.
 */
export function deskPlacement(doctor: DoctorSchedule, { date, time, outsideHours }: Chosen, now: Date) {
  const refused = !doctor.active || !withinDeskTimes(date, time, now) || isOnLeave(doctor.leaves, date, time);
  const published = sessionSlots(doctor.sessions, isoWeekday(date)).includes(time);
  if (refused || (!published && !outsideHours)) throw new AppError('SLOT_UNAVAILABLE');
  return { arranged: !published, agreedByCall: doctor.bookingMode === 'call' };
}
