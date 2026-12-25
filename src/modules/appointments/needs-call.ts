import type { Database } from '../../db/client.js';
import { ACTIVE_STATUSES } from '../../db/schema.js';
import { fitsSchedule, isOnLeave } from '../../lib/slots.js';
import { localNow, toEpochMs } from '../../lib/time.js';
import { findSchedules } from '../directory/repository.js';
import type { AppointmentRow } from './repository.js';

export function isChangeable(row: AppointmentRow, now: Date): boolean {
  return (
    (ACTIVE_STATUSES as readonly string[]).includes(row.status) &&
    toEpochMs(row.date, row.time) > now.getTime()
  );
}

/** Loads the relevant schedules once and returns a predicate for the given rows. */
export async function strandedChecker(db: Database, rows: readonly AppointmentRow[], now: Date) {
  const ids = [...new Set(rows.filter((row) => isChangeable(row, now)).map((row) => row.doctorId))];
  const schedules = await findSchedules(db, localNow(now).date, { ids });
  const byId = new Map(schedules.map((schedule) => [schedule.id, schedule]));
  return (row: AppointmentRow): boolean => {
    if (!isChangeable(row, now)) return false;
    const doctor = byId.get(row.doctorId);
    if (!doctor || !doctor.active) return true;
    // Staff chose this time outside the published hours, so only leave can still undo it.
    if (row.arranged) return isOnLeave(doctor.leaves, row.date, row.time);
    if (doctor.bookingMode !== 'online' && !row.agreedByCall) return true;
    return !fitsSchedule(doctor, row.date, row.time);
  };
}
