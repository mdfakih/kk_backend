import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { connectEmbedded, MIGRATIONS_FOLDER } from '../../src/db/client.js';

let folder: string | undefined;
afterAll(async () => void (folder && (await rm(folder, { recursive: true, force: true }))));

/** A copy of the migrations folder that stops after the first one. */
async function firstOnly() {
  folder = await mkdtemp(join(tmpdir(), 'kazi-migrations-'));
  await cp(MIGRATIONS_FOLDER, folder, { recursive: true });
  const journalFile = join(folder, 'meta', '_journal.json');
  const journal = JSON.parse(await readFile(journalFile, 'utf8'));
  await writeFile(journalFile, JSON.stringify({ ...journal, entries: journal.entries.slice(0, 1) }));
  return folder;
}

describe('migrating a database that already has rows', () => {
  it('keeps them and fills in the new columns', async () => {
    const connection = await connectEmbedded();
    try {
      await connection.migrate(await firstOnly());
      await connection.db.execute(sql`insert into doctors
        (slug, name, qualifications, title, specialities, focus, background, booking_mode, sort)
        values ('a', 'A', '[]', 't', '[]', '[]', '[]', 'online', 0)`);
      await connection.db.execute(sql`insert into appointments
        (reference, request_id, doctor_id, date, time, patient_name, phone, visit_type, language)
        select 'KK-222222', gen_random_uuid(), id, '2027-01-01', '10:00', 'P', '9876543210', 'new', 'en' from doctors`);
      await connection.db.execute(sql`insert into staff (email, name, password_hash) values ('a@b.org', 'A', 'x')`);
      await connection.migrate();
      const appointment = await connection.db.execute(sql`select source, place, note, arranged from appointments`);
      const account = await connection.db.execute(sql`select role, doctor_id, active from staff`);
      expect((appointment as unknown as { rows: unknown[] }).rows).toEqual([
        { source: 'web', place: null, note: null, arranged: false },
      ]);
      expect((account as unknown as { rows: unknown[] }).rows).toEqual([
        { role: 'admin', doctor_id: null, active: true },
      ]);
    } finally {
      await connection.close();
    }
  });
});
