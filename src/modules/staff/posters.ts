import { and, count, desc, eq, gte, max } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { appointments } from '../../db/schema.js';

const DAYS = 90;

/** How often each printed code led to a booking. Cancelled ones count too: the code was used. */
export async function posterStats(db: Database, now: Date) {
  const since = new Date(now.getTime() - DAYS * 86_400_000);
  const rows = await db
    .select({ place: appointments.place, bookings: count(), lastBookedAt: max(appointments.createdAt) })
    .from(appointments)
    .where(and(eq(appointments.source, 'qr'), gte(appointments.createdAt, since)))
    .groupBy(appointments.place)
    .orderBy(desc(count()), desc(max(appointments.createdAt)));
  return rows.map((row) => ({ ...row, lastBookedAt: row.lastBookedAt?.toISOString() ?? null }));
}
