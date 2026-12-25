import { and, asc, eq, gte } from 'drizzle-orm';
import type { z } from 'zod';
import type { Database } from '../../db/client.js';
import { appointments, doctors, leaves, sessions } from '../../db/schema.js';
import { AppError } from '../../lib/errors.js';
import { isOnLeave, type Session } from '../../lib/slots.js';
import { localNow } from '../../lib/time.js';
import { upcoming } from '../appointments/repository.js';
import { toStaffDoctor } from '../directory/mapper.js';
import { findSchedules } from '../directory/repository.js';
import type { doctorPatchSchema, LeaveInput } from './schema.js';

export async function listDoctors(db: Database, now: Date, scope: string | undefined) {
  const filter = scope === undefined ? {} : { ids: [scope] };
  return (await findSchedules(db, localNow(now).date, filter)).map(toStaffDoctor);
}

export async function getDoctor(db: Database, now: Date, slug: string, scope?: string) {
  const [doctor] = await findSchedules(db, localNow(now).date, { slug });
  if (!doctor || (scope !== undefined && doctor.id !== scope)) throw new AppError('NOT_FOUND');
  return doctor;
}

export async function patchDoctor(
  db: Database,
  now: Date,
  slug: string,
  change: z.output<typeof doctorPatchSchema>,
) {
  const { id } = await getDoctor(db, now, slug);
  await db.update(doctors).set(change).where(eq(doctors.id, id));
  return toStaffDoctor(await getDoctor(db, now, slug));
}

export async function replaceSessions(db: Database, now: Date, slug: string, next: Session[]) {
  const { id } = await getDoctor(db, now, slug);
  await db.transaction(async (tx) => {
    // Lock the doctor so two simultaneous replacements cannot merge into overlapping hours.
    await tx.select({ id: doctors.id }).from(doctors).where(eq(doctors.id, id)).for('update');
    await tx.delete(sessions).where(eq(sessions.doctorId, id));
    if (next.length > 0) {
      await tx.insert(sessions).values(next.map((session) => ({ ...session, doctorId: id })));
    }
  });
  return toStaffDoctor(await getDoctor(db, now, slug));
}

const toLeave = (row: typeof leaves.$inferSelect) => ({
  id: row.id,
  from: row.from,
  to: row.to,
  start: row.start,
  end: row.end,
  note: row.note,
});

export async function listLeave(db: Database, now: Date, slug: string, scope: string | undefined) {
  const { id } = await getDoctor(db, now, slug, scope);
  const rows = await db
    .select()
    .from(leaves)
    .where(and(eq(leaves.doctorId, id), gte(leaves.to, localNow(now).date)))
    .orderBy(asc(leaves.from), asc(leaves.start));
  return rows.map(toLeave);
}

export async function addLeave(
  db: Database,
  now: Date,
  slug: string,
  input: LeaveInput,
  scope: string | undefined,
) {
  const { id } = await getDoctor(db, now, slug, scope);
  const at = localNow(now);
  if (input.to < at.date) {
    throw new AppError('VALIDATION', { fields: { to: 'out_of_range' } });
  }
  const block = { ...input, start: input.start ?? null, end: input.end ?? null };
  const [row] = await db
    .insert(leaves)
    .values({ ...block, note: input.note ?? null, doctorId: id })
    .returning();
  if (!row) throw new Error('Insert returned no row');
  const booked = await db
    .select({ date: appointments.date, time: appointments.time })
    .from(appointments)
    .where(and(eq(appointments.doctorId, id), upcoming(at)));
  const affected = booked.filter((slot) => isOnLeave([block], slot.date, slot.time));
  return { ...toLeave(row), affectedAppointments: affected.length };
}

export async function removeLeave(db: Database, id: string, scope: string | undefined) {
  const own = scope === undefined ? undefined : eq(leaves.doctorId, scope);
  const removed = await db.delete(leaves).where(and(eq(leaves.id, id), own)).returning({ id: leaves.id });
  if (removed.length === 0) throw new AppError('NOT_FOUND');
  return { ok: true };
}
