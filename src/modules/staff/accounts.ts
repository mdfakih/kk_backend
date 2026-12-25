import { and, eq, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { doctors, staff } from '../../db/schema.js';
import { violatedConstraint } from '../../lib/db-errors.js';
import { AppError } from '../../lib/errors.js';
import { hashPassword, sessionMark, verifyPassword } from '../../lib/secrets.js';
import type { AccountPatch, NewAccountInput, PasswordInput } from './accounts.schema.js';
import { findAccounts, toAccount } from './users.js';

export async function listAccounts(db: Database) {
  return (await findAccounts(db)).map(toAccount);
}

async function getAccount(db: Database, id: string) {
  const [row] = await findAccounts(db, eq(staff.id, id));
  if (!row) throw new AppError('NOT_FOUND');
  return toAccount(row);
}

async function doctorIdFor(db: Database, slug: string | undefined): Promise<string | null> {
  if (slug === undefined) return null;
  const [doctor] = await db.select({ id: doctors.id }).from(doctors).where(eq(doctors.slug, slug));
  if (!doctor) throw new AppError('VALIDATION', { fields: { doctorSlug: 'invalid' } });
  return doctor.id;
}

/** Emails are stored in lower case, so the unique constraint covers every spelling. */
export async function createAccount(db: Database, input: NewAccountInput, now: Date) {
  const { doctorSlug, password, ...details } = input;
  const doctorId = await doctorIdFor(db, doctorSlug);
  const passwordHash = await hashPassword(password);
  try {
    const [row] = await db
      .insert(staff)
      .values({ ...details, doctorId, passwordHash, createdAt: now })
      .returning({ id: staff.id });
    if (!row) throw new Error('Insert returned no row');
    return await getAccount(db, row.id);
  } catch (error) {
    if (violatedConstraint(error) === 'staff_email_unique') throw new AppError('EMAIL_TAKEN');
    throw error;
  }
}

/**
 * Account changes queue behind one lock and re-check the person making them, so two
 * administrators cannot switch each other off at the same moment.
 */
export async function updateAccount(db: Database, actorId: string, id: string, change: AccountPatch) {
  const isOwn = id.toLowerCase() === actorId.toLowerCase();
  // The own password goes through changeOwnPassword, which asks for the present one.
  if (isOwn && (change.active === false || change.password !== undefined)) throw new AppError('FORBIDDEN');
  const { password, ...rest } = change;
  const passwordHash = password === undefined ? undefined : await hashPassword(password);
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('staff-accounts', 0))`);
    const [actor] = await tx.select({ active: staff.active }).from(staff).where(eq(staff.id, actorId));
    if (!actor?.active) throw new AppError('UNAUTHENTICATED');
    const ended = change.active === false ? sql`${staff.sessionEpoch} + 1` : undefined;
    const changed = await tx
      .update(staff)
      .set({ ...rest, passwordHash, sessionEpoch: ended })
      .where(eq(staff.id, id))
      .returning({ id: staff.id });
    if (changed.length === 0) throw new AppError('NOT_FOUND');
  });
  return getAccount(db, id);
}

/** Returns the mark for the caller's new session; every older one stops matching. */
export async function changeOwnPassword(db: Database, id: string, { current, next }: PasswordInput) {
  const wrong = () => new AppError('VALIDATION', { fields: { current: 'invalid' } });
  const [row] = await db.select().from(staff).where(eq(staff.id, id));
  if (!row || !(await verifyPassword(current, row.passwordHash))) throw wrong();
  const passwordHash = await hashPassword(next);
  // The old hash is part of the condition: if it changed meanwhile, `current` is no longer right.
  const [updated] = await db
    .update(staff)
    .set({ passwordHash })
    .where(and(eq(staff.id, id), eq(staff.passwordHash, row.passwordHash)))
    .returning({ epoch: staff.sessionEpoch });
  if (!updated) throw wrong();
  return sessionMark(passwordHash, updated.epoch);
}
