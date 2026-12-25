import { and, between, eq, inArray, ne } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { appointments } from '../../db/schema.js';
import { AppError } from '../../lib/errors.js';
import { buildDay, WINDOW_DAYS, withinDeskTimes, type DayAvailability } from '../../lib/slots.js';
import { addDays, localNow } from '../../lib/time.js';
import { findSchedules, type DoctorSchedule } from '../directory/repository.js';

/** Occupied times keyed by doctor id and date. */
async function takenSlots(db: Database, doctorIds: string[], from: string, to: string) {
  const rows = await db
    .select({ doctorId: appointments.doctorId, date: appointments.date, time: appointments.time })
    .from(appointments)
    .where(
      and(
        inArray(appointments.doctorId, doctorIds),
        between(appointments.date, from, to),
        ne(appointments.status, 'cancelled'),
      ),
    );
  const byDay = new Map<string, Set<string>>();
  for (const row of rows) {
    const key = `${row.doctorId}|${row.date}`;
    byDay.set(key, (byDay.get(key) ?? new Set()).add(row.time));
  }
  return (doctorId: string, date: string): ReadonlySet<string> =>
    byDay.get(`${doctorId}|${date}`) ?? new Set();
}

const NO_HOURS = { sessions: [], leaves: [] };

export async function doctorAvailability(
  db: Database,
  now: Date,
  slug: string,
  from: string | undefined,
  days: number,
): Promise<DayAvailability[]> {
  const today = localNow(now).date;
  const start = from ?? today;
  const [doctor] = await findSchedules(db, today, { slug, activeOnly: true });
  if (!doctor) throw new AppError('NOT_FOUND');
  const schedule = doctor.bookingMode === 'online' ? doctor : NO_HOURS;
  const taken = await takenSlots(db, [doctor.id], start, addDays(start, days - 1));
  return Array.from({ length: days }, (_, offset) => {
    const date = addDays(start, offset);
    return buildDay(schedule, date, taken(doctor.id, date), now);
  });
}

/** For the desk: call-only doctors keep their hours, and a hidden doctor has nothing to give out. */
export async function deskAvailability(
  db: Database,
  now: Date,
  doctor: DoctorSchedule,
  from: string | undefined,
  days: number,
): Promise<DayAvailability[]> {
  const start = from ?? localNow(now).date;
  const schedule = doctor.active ? doctor : NO_HOURS;
  const taken = await takenSlots(db, [doctor.id], start, addDays(start, days - 1));
  return Array.from({ length: days }, (_, offset) => {
    const date = addDays(start, offset);
    return buildDay(schedule, date, taken(doctor.id, date), now, withinDeskTimes);
  });
}

export async function nextAvailable(db: Database, now: Date, speciality: string | undefined) {
  const today = localNow(now).date;
  const doctors = (await findSchedules(db, today, { activeOnly: true })).filter(
    (doctor) =>
      doctor.bookingMode === 'online' &&
      (speciality === undefined || doctor.specialities.includes(speciality)),
  );
  if (doctors.length === 0) return [];
  const ids = doctors.map((doctor) => doctor.id);
  const taken = await takenSlots(db, ids, today, addDays(today, WINDOW_DAYS));

  const earliest = (doctor: (typeof doctors)[number]) => {
    for (let offset = 0; offset <= WINDOW_DAYS; offset += 1) {
      const date = addDays(today, offset);
      const day = buildDay(doctor, date, taken(doctor.id, date), now);
      const slot = day.slots.find((candidate) => candidate.available);
      if (slot) return [{ doctorSlug: doctor.slug, date, time: slot.time }];
    }
    return [];
  };
  return doctors
    .flatMap(earliest)
    .sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`));
}
