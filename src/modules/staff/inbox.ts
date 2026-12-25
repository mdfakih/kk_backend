import { count, desc, eq } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { applications, enquiries, feedback } from '../../db/schema.js';
import { AppError } from '../../lib/errors.js';
import { INBOX_STATUSES, type InboxType } from './schema.js';

const TABLES = { enquiry: enquiries, application: applications, feedback } as const;

type Row =
  | typeof enquiries.$inferSelect
  | typeof applications.$inferSelect
  | typeof feedback.$inferSelect;

/** Explicit field lists: a new column is not exposed until it is added here. */
function toInboxRow(row: Row) {
  const base = {
    id: row.id,
    name: row.name,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    message: row.message,
  };
  if ('rating' in row) {
    const { rating, department, mayPublish } = row;
    return { ...base, rating, department, mayPublish };
  }
  const contact = { ...base, phone: row.phone, email: row.email };
  if ('topic' in row) return { ...contact, topic: row.topic };
  const { department, qualification, experienceYears } = row;
  return { ...contact, department, qualification, experienceYears };
}

export async function listInbox(
  db: Database,
  query: { type: InboxType; status?: string | undefined; page: number; limit: number },
) {
  const { type, status, page, limit } = query;
  if (status && !INBOX_STATUSES[type].includes(status)) {
    throw new AppError('VALIDATION', { fields: { status: 'invalid' } });
  }
  const table = TABLES[type];
  const where = status ? eq(table.status, status) : undefined;
  const rows: Row[] = await db
    .select()
    .from(table)
    .where(where)
    .orderBy(desc(table.createdAt))
    .limit(limit)
    .offset((page - 1) * limit);
  const [total] = await db.select({ value: count() }).from(table).where(where);
  return { rows: rows.map(toInboxRow), meta: { total: total?.value ?? 0, page, limit } };
}

export async function setInboxStatus(db: Database, type: InboxType, id: string, status: string) {
  const table = TABLES[type];
  const [row]: Row[] = await db.update(table).set({ status }).where(eq(table.id, id)).returning();
  if (!row) throw new AppError('NOT_FOUND');
  return toInboxRow(row);
}
