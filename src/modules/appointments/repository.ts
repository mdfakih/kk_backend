import { and, count, eq, gt, inArray, or, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { ACTIVE_STATUSES, appointments, doctors } from '../../db/schema.js';
import type { LocalNow } from '../../lib/time.js';

export type AppointmentRow = typeof appointments.$inferSelect;
export type DoctorSummary = { slug: string; name: string; title: string };
export type AppointmentRecord = { appointment: AppointmentRow; doctor: DoctorSummary };

const doctorSummary = { slug: doctors.slug, name: doctors.name, title: doctors.title };

export function selectRecords(db: Database) {
  return db
    .select({ appointment: appointments, doctor: doctorSummary })
    .from(appointments)
    .innerJoin(doctors, eq(appointments.doctorId, doctors.id))
    .$dynamic();
}

async function first(db: Database, condition: ReturnType<typeof and>) {
  const [record] = await selectRecords(db).where(condition);
  return record ?? null;
}

export const findById = (db: Database, id: string) => first(db, eq(appointments.id, id));

export const findByRequestId = (db: Database, requestId: string) =>
  first(db, eq(appointments.requestId, requestId));

export const findByIdentity = (db: Database, reference: string, phone: string) =>
  first(db, and(eq(appointments.reference, reference), eq(appointments.phone, phone)));

/** Booked or confirmed and not yet started. */
export function upcoming(at: LocalNow) {
  return and(
    inArray(appointments.status, [...ACTIVE_STATUSES]),
    or(
      gt(appointments.date, at.date),
      and(eq(appointments.date, at.date), gt(appointments.time, at.time)),
    ),
  );
}

/** Serialises bookings for one phone number until the surrounding transaction ends. */
export async function lockPhone(db: Database, phone: string): Promise<void> {
  await db.execute(sql`select pg_advisory_xact_lock(hashtextextended(${phone}, 0))`);
}

export async function countUpcoming(db: Database, phone: string, at: LocalNow): Promise<number> {
  const [row] = await db
    .select({ value: count() })
    .from(appointments)
    .where(and(eq(appointments.phone, phone), upcoming(at)));
  return row?.value ?? 0;
}

export async function insertAppointment(
  db: Database,
  values: typeof appointments.$inferInsert,
): Promise<AppointmentRow> {
  const [row] = await db.insert(appointments).values(values).returning();
  if (!row) throw new Error('Insert returned no row');
  return row;
}

type Change = Partial<Omit<AppointmentRow, 'id' | 'reference' | 'requestId' | 'doctorId' | 'createdAt'>>;

/** The condition carries the allowed statuses; null means nothing was in a changeable state. */
export async function updateWhere(
  db: Database,
  condition: ReturnType<typeof and>,
  change: Change,
): Promise<AppointmentRow | null> {
  const [row] = await db.update(appointments).set(change).where(condition).returning();
  return row ?? null;
}
