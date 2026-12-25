import { eq } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { staff } from '../../db/schema.js';
import { AppError } from '../../lib/errors.js';
import { hashPassword, sessionMark, verifyPassword } from '../../lib/secrets.js';
import { findAccounts, toSessionUser } from './users.js';

let placeholderHash: Promise<string> | undefined;

/**
 * Unknown emails are checked against a placeholder so they take as long as a wrong password.
 * A switched-off account gets the very same answer.
 */
export async function authenticate(db: Database, email: string, password: string) {
  placeholderHash ??= hashPassword('placeholder-for-timing-only');
  const [row] = await findAccounts(db, eq(staff.email, email));
  const valid = await verifyPassword(password, row?.passwordHash ?? (await placeholderHash));
  if (!row || !valid || !row.active) {
    throw new AppError('UNAUTHENTICATED', { message: 'Wrong email or password.' });
  }
  return { user: toSessionUser(row), mark: sessionMark(row.passwordHash, row.sessionEpoch) };
}
