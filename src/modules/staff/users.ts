import { asc, eq, type SQL } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { doctors, staff } from '../../db/schema.js';
import type { SessionUser, StaffUser } from '../../lib/router.js';

export type AccountRow = typeof staff.$inferSelect & { doctor: StaffUser['doctor'] };

/** Accounts with the doctor they belong to, by name. */
export async function findAccounts(db: Database, condition?: SQL): Promise<AccountRow[]> {
  const rows = await db
    .select({ account: staff, slug: doctors.slug, doctorName: doctors.name })
    .from(staff)
    .leftJoin(doctors, eq(staff.doctorId, doctors.id))
    .where(condition)
    .orderBy(asc(staff.name), asc(staff.email));
  return rows.map(({ account, slug, doctorName }) => ({
    ...account,
    doctor: slug !== null && doctorName !== null ? { slug, name: doctorName } : null,
  }));
}

export const toSessionUser = ({ id, name, email, role, doctor, doctorId }: AccountRow): SessionUser => ({
  id, name, email, role, doctor, doctorId,
});

/** What leaves the server: built field by field so the hash can never slip through. */
export const toStaffUser = ({ id, name, email, role, doctor }: SessionUser | AccountRow): StaffUser => ({
  id, name, email, role, doctor,
});

export const toAccount = (row: AccountRow) => ({
  ...toStaffUser(row),
  active: row.active,
  createdAt: row.createdAt.toISOString(),
});
