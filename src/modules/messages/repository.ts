import { and, desc, eq } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { applications, enquiries, feedback } from '../../db/schema.js';
import { localNow } from '../../lib/time.js';

export async function addEnquiry(db: Database, values: typeof enquiries.$inferInsert) {
  await db.insert(enquiries).values(values);
}

export async function addApplication(db: Database, values: typeof applications.$inferInsert) {
  await db.insert(applications).values(values);
}

export async function addFeedback(db: Database, values: typeof feedback.$inferInsert) {
  await db.insert(feedback).values(values);
}

/** Only what staff approved and the author agreed to publish. */
export async function publishedFeedback(db: Database) {
  const rows = await db
    .select()
    .from(feedback)
    .where(and(eq(feedback.status, 'approved'), eq(feedback.mayPublish, true)))
    .orderBy(desc(feedback.createdAt))
    .limit(12);
  return rows.map((row) => ({
    name: row.name,
    rating: row.rating,
    message: row.message,
    department: row.department,
    date: localNow(row.createdAt).date,
  }));
}
