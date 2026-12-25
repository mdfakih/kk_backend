import { and, asc, count, eq, gte, ilike, inArray, like, lte, or } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { appointments, doctors, type AppointmentStatus } from '../../db/schema.js';
import { AppError } from '../../lib/errors.js';
import { normalisePhone } from '../../lib/phone.js';
import { localNow } from '../../lib/time.js';
import { toStaffRow, toStaffRows } from '../appointments/mapper.js';
import { strandedChecker } from '../appointments/needs-call.js';
import { findById, selectRecords, updateWhere, upcoming } from '../appointments/repository.js';
import type { AppointmentsQuery, StatusInput } from './schema.js';

const escapeLike = (value: string) => value.replace(/[\\%_]/g, '\\$&');

function search(q: string) {
  const pattern = `%${escapeLike(q)}%`;
  const digits = normalisePhone(q) ?? q;
  return or(
    ilike(appointments.patientName, pattern),
    ilike(appointments.reference, pattern),
    like(appointments.phone, `%${escapeLike(digits)}%`),
  );
}

const inScope = (scope: string | undefined) =>
  scope === undefined ? undefined : eq(appointments.doctorId, scope);

function filters(query: AppointmentsQuery, scope: string | undefined) {
  return [
    inScope(scope),
    query.from ? gte(appointments.date, query.from) : undefined,
    query.to ? lte(appointments.date, query.to) : undefined,
    query.status ? eq(appointments.status, query.status) : undefined,
    query.doctor ? eq(doctors.slug, query.doctor) : undefined,
    query.q ? search(query.q) : undefined,
  ];
}

const ordering = [asc(appointments.date), asc(appointments.time), asc(appointments.createdAt)];

/** Every upcoming appointment that no longer fits the doctor's hours, leave or status. */
export async function findStranded(db: Database, now: Date, extra: ReturnType<typeof filters> = []) {
  const records = await selectRecords(db)
    .where(and(upcoming(localNow(now)), ...extra))
    .orderBy(...ordering);
  const stranded = await strandedChecker(db, records.map((r) => r.appointment), now);
  return records.filter((record) => stranded(record.appointment));
}

export async function listAppointments(
  db: Database,
  query: AppointmentsQuery,
  now: Date,
  scope: string | undefined,
) {
  const { page, limit } = query;
  const offset = (page - 1) * limit;

  if (query.needsCall === 'true') {
    // Computed on read, so filtering and paging happen here; upcoming rows are bounded by the window.
    const all = await findStranded(db, now, filters(query, scope));
    const rows = all.slice(offset, offset + limit).map((record) => toStaffRow(record, now, true));
    return { rows, meta: { total: all.length, page, limit } };
  }

  const where = and(...filters(query, scope));
  const records = await selectRecords(db).where(where).orderBy(...ordering).limit(limit).offset(offset);
  const [total] = await db
    .select({ value: count() })
    .from(appointments)
    .innerJoin(doctors, eq(appointments.doctorId, doctors.id))
    .where(where);
  return {
    rows: await toStaffRows(db, records, now),
    meta: { total: total?.value ?? 0, page, limit },
  };
}

/** A patient who has been seen, or did not come, has no appointment left to cancel. */
const changeableFrom = (next: StatusInput['status']): AppointmentStatus[] =>
  next === 'cancelled' ? ['booked', 'confirmed'] : ['booked', 'confirmed', 'completed', 'no_show'];

/** The row if it exists and is in scope; otherwise it might as well not exist. */
export async function getRecord(db: Database, id: string, scope?: string) {
  const record = await findById(db, id);
  if (!record || (scope !== undefined && record.appointment.doctorId !== scope)) {
    throw new AppError('NOT_FOUND');
  }
  return record;
}

/** The date, time and status the screen showed are part of the condition, so a moved booking is not touched. */
export async function changeStatus(
  db: Database,
  id: string,
  input: StatusInput,
  now: Date,
  scope: string | undefined,
) {
  const condition = and(
    eq(appointments.id, id),
    inScope(scope),
    eq(appointments.date, input.date),
    eq(appointments.time, input.time),
    inArray(appointments.status, changeableFrom(input.status)),
    input.was && eq(appointments.status, input.was),
  );
  const updated = await updateWhere(db, condition, { status: input.status });
  const record = await getRecord(db, id, scope);
  if (!updated) {
    const { status, date, time } = record.appointment;
    const outdated = date !== input.date || time !== input.time || (input.was !== undefined && status !== input.was);
    throw new AppError(status !== 'cancelled' && outdated ? 'STALE' : 'NOT_CHANGEABLE');
  }
  const [row] = await toStaffRows(db, [{ ...record, appointment: updated }], now);
  return row;
}
