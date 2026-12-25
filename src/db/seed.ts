import { readFile } from 'node:fs/promises';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Env } from '../config/env.js';
import { hashPassword } from '../lib/secrets.js';
import type { Database } from './client.js';
import { doctors, sessions, specialities, staff } from './schema.js';

const DIRECTORY_FILE = new URL('../../data/directory.json', import.meta.url);

const directorySchema = z.object({
  specialities: z.array(z.object({ slug: z.string(), name: z.string() })),
  doctors: z.array(
    z.object({
      slug: z.string(),
      name: z.string(),
      qualifications: z.array(z.string()),
      title: z.string(),
      role: z.string().nullable().default(null),
      specialities: z.array(z.string()),
      focus: z.array(z.string()),
      background: z.array(z.string()),
      photo: z.string().nullable().default(null),
      bookingMode: z.enum(['online', 'call']),
      sessions: z.array(z.object({ weekday: z.number(), start: z.string(), end: z.string() })),
    }),
  ),
});

export type Directory = z.output<typeof directorySchema>;

export async function readDirectory(): Promise<Directory> {
  return directorySchema.parse(JSON.parse(await readFile(DIRECTORY_FILE, 'utf8')));
}

/** Adds only doctors that do not exist yet, so staff edits are never overwritten. */
export async function seedDirectory(db: Database, directory: Directory): Promise<void> {
  await db.transaction(async (tx) => {
    for (const [sort, speciality] of directory.specialities.entries()) {
      await tx.insert(specialities).values({ ...speciality, sort }).onConflictDoNothing();
    }
    for (const [sort, { sessions: hours, ...doctor }] of directory.doctors.entries()) {
      const [created] = await tx
        .insert(doctors)
        .values({ ...doctor, sort })
        .onConflictDoNothing({ target: doctors.slug })
        .returning({ id: doctors.id });
      if (created && hours.length > 0) {
        await tx.insert(sessions).values(hours.map((hour) => ({ ...hour, doctorId: created.id })));
      }
    }
  });
}

export async function seedStaff(
  db: Database,
  env: Pick<Env, 'STAFF_EMAIL' | 'STAFF_PASSWORD' | 'STAFF_NAME'>,
  warn: (message: string) => void = console.warn,
): Promise<void> {
  const { STAFF_EMAIL: email, STAFF_PASSWORD: password, STAFF_NAME: name } = env;
  if (!email || !password || !name) {
    warn('No staff account created: set STAFF_EMAIL, STAFF_PASSWORD and STAFF_NAME.');
    return;
  }
  await db
    .insert(staff)
    .values({ email: email.toLowerCase(), name, role: 'admin', passwordHash: await hashPassword(password) })
    .onConflictDoNothing({ target: staff.email });
}

/** Gives an existing account the password from the environment, which also ends its open sessions. */
export async function resetStaffPassword(
  db: Database,
  { STAFF_EMAIL: email, STAFF_PASSWORD: password }: Pick<Env, 'STAFF_EMAIL' | 'STAFF_PASSWORD'>,
): Promise<boolean> {
  if (!email || !password) return false;
  const changed = await db
    .update(staff)
    .set({ passwordHash: await hashPassword(password) })
    .where(eq(staff.email, email.toLowerCase()))
    .returning({ id: staff.id });
  return changed.length > 0;
}

export async function seed(db: Database, env: Env): Promise<void> {
  await seedDirectory(db, await readDirectory());
  await seedStaff(db, env);
}
