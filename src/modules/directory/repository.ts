import { and, asc, eq, gte, inArray } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { doctors, leaves, sessions, specialities } from '../../db/schema.js';
import type { LeaveBlock, Session } from '../../lib/slots.js';

export type DoctorRow = typeof doctors.$inferSelect;
export type DoctorSchedule = DoctorRow & { sessions: Session[]; leaves: LeaveBlock[] };

export function listSpecialities(db: Database) {
  return db
    .select({ slug: specialities.slug, name: specialities.name })
    .from(specialities)
    .orderBy(asc(specialities.sort));
}

type Filter = { slug?: string; ids?: string[]; activeOnly?: boolean };

/** Doctors with their weekly hours and any leave that has not ended before `today`. */
export async function findSchedules(
  db: Database,
  today: string,
  { slug, ids, activeOnly }: Filter = {},
): Promise<DoctorSchedule[]> {
  if (ids && ids.length === 0) return [];
  const rows = await db
    .select()
    .from(doctors)
    .where(
      and(
        slug === undefined ? undefined : eq(doctors.slug, slug),
        ids ? inArray(doctors.id, ids) : undefined,
        activeOnly ? eq(doctors.active, true) : undefined,
      ),
    )
    .orderBy(asc(doctors.sort));
  if (rows.length === 0) return [];
  const found = rows.map((row) => row.id);
  // Sequential on purpose: callers may pass a transaction, which is a single connection.
  const hours = await db
    .select()
    .from(sessions)
    .where(inArray(sessions.doctorId, found))
    .orderBy(asc(sessions.weekday), asc(sessions.start));
  const away = await db
    .select()
    .from(leaves)
    .where(and(inArray(leaves.doctorId, found), gte(leaves.to, today)));
  return rows.map((row) => ({
    ...row,
    sessions: hours
      .filter((hour) => hour.doctorId === row.id)
      .map(({ weekday, start, end }) => ({ weekday, start, end })),
    leaves: away
      .filter((leave) => leave.doctorId === row.id)
      .map(({ from, to, start, end }) => ({ from, to, start, end })),
  }));
}
