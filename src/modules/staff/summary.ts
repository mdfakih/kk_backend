import { and, between, count, eq, ne, type SQL } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import {
  APPOINTMENT_STATUSES, applications, appointments, doctors, enquiries, feedback,
} from '../../db/schema.js';
import { addDays, localNow } from '../../lib/time.js';
import { findStranded } from './appointments.js';

async function countNew(
  db: Database,
  table: typeof enquiries | typeof applications | typeof feedback,
) {
  const [row] = await db.select({ value: count() }).from(table).where(eq(table.status, 'new'));
  return row?.value ?? 0;
}

async function newMessages(db: Database) {
  return {
    enquiries: await countNew(db, enquiries),
    applications: await countNew(db, applications),
    feedback: await countNew(db, feedback),
  };
}

async function todayByStatus(db: Database, today: string, own: SQL | undefined) {
  const rows = await db
    .select({ status: appointments.status, value: count() })
    .from(appointments)
    .where(and(eq(appointments.date, today), own))
    .groupBy(appointments.status);
  const byStatus = Object.fromEntries(
    APPOINTMENT_STATUSES.map((status) => [
      status,
      rows.find((row) => row.status === status)?.value ?? 0,
    ]),
  );
  return { total: rows.reduce((sum, row) => sum + row.value, 0), ...byStatus };
}

/** Cancelled bookings are left out of the forward view and the per-doctor list. */
export async function summary(db: Database, now: Date, scope: string | undefined) {
  const own = scope === undefined ? undefined : eq(appointments.doctorId, scope);
  const today = localNow(now).date;
  const live = ne(appointments.status, 'cancelled');
  const week = Array.from({ length: 7 }, (_, offset) => addDays(today, offset));
  const perDay = await db
    .select({ date: appointments.date, value: count() })
    .from(appointments)
    .where(and(between(appointments.date, today, addDays(today, 6)), live, own))
    .groupBy(appointments.date);
  const byDoctorToday = await db
    .select({ slug: doctors.slug, name: doctors.name, count: count() })
    .from(appointments)
    .innerJoin(doctors, eq(appointments.doctorId, doctors.id))
    .where(and(eq(appointments.date, today), live, own))
    .groupBy(doctors.slug, doctors.name, doctors.sort)
    .orderBy(doctors.sort);

  return {
    today: await todayByStatus(db, today, own),
    next7Days: week.map((date) => ({
      date,
      count: perDay.find((row) => row.date === date)?.value ?? 0,
    })),
    byDoctorToday,
    // Messages are office work, so a doctor's screen shows none.
    newMessages: scope === undefined ? await newMessages(db) : { enquiries: 0, applications: 0, feedback: 0 },
    needsCall: (await findStranded(db, now, [own])).length,
  };
}
