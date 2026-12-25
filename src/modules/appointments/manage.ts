import { and, eq } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { appointments } from '../../db/schema.js';
import { violatedConstraint } from '../../lib/db-errors.js';
import { AppError } from '../../lib/errors.js';
import { localNow } from '../../lib/time.js';
import { findSchedules } from '../directory/repository.js';
import { assertBookable } from './booking.js';
import { isChangeable } from './needs-call.js';
import { findByIdentity, updateWhere, upcoming, type AppointmentRecord } from './repository.js';
import type { Identity, RescheduleInput } from './schema.js';

/** One message for a wrong reference and a wrong phone, so neither can be probed. */
export async function lookup(db: Database, identity: Identity): Promise<AppointmentRecord> {
  const record = await findByIdentity(db, identity.reference, identity.phone);
  if (!record) {
    throw new AppError('NOT_FOUND', {
      message: 'No appointment matches that reference and phone number.',
    });
  }
  return record;
}

const changeable = (id: string, now: Date) => and(eq(appointments.id, id), upcoming(localNow(now)));

export async function cancel(db: Database, identity: Identity, now: Date) {
  const record = await lookup(db, identity);
  const appointment = await updateWhere(db, changeable(record.appointment.id, now), {
    status: 'cancelled',
  });
  if (!appointment) throw new AppError('NOT_CHANGEABLE');
  return { ...record, appointment };
}

/** A single UPDATE: if the new slot is taken, the old one is untouched. */
export async function reschedule(db: Database, input: RescheduleInput, now: Date) {
  const record = await lookup(db, input);
  if (!isChangeable(record.appointment, now)) throw new AppError('NOT_CHANGEABLE');
  const [doctor] = await findSchedules(db, localNow(now).date, {
    ids: [record.appointment.doctorId],
    activeOnly: true,
  });
  if (!doctor) throw new AppError('SLOT_UNAVAILABLE');
  assertBookable(doctor, input.date, input.time, now);
  try {
    const appointment = await updateWhere(db, changeable(record.appointment.id, now), {
      date: input.date,
      time: input.time,
      status: 'booked',
      // The patient chose a published time, so nothing staff arranged applies any more.
      arranged: false,
      agreedByCall: false,
    });
    if (!appointment) throw new AppError('NOT_CHANGEABLE');
    return { ...record, appointment };
  } catch (error) {
    if (violatedConstraint(error) === 'appointments_slot_key') throw new AppError('SLOT_TAKEN');
    throw error;
  }
}
