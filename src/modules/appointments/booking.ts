import type { Database } from '../../db/client.js';
import type { appointments } from '../../db/schema.js';
import { violatedConstraint } from '../../lib/db-errors.js';
import { AppError } from '../../lib/errors.js';
import { createReference } from '../../lib/reference.js';
import { isBookable } from '../../lib/slots.js';
import { localNow } from '../../lib/time.js';
import { findSchedules, type DoctorSchedule } from '../directory/repository.js';
import {
  countUpcoming, findByRequestId, insertAppointment, lockPhone, type AppointmentRecord,
} from './repository.js';
import type { BookingInput } from './schema.js';

export const MAX_UPCOMING_PER_PHONE = 3;
const REFERENCE_ATTEMPTS = 3;

export type Booked = { record: AppointmentRecord; created: boolean };

type Row = typeof appointments.$inferInsert;

/** A booking still to be stored. The public form and the desk differ only in these parts. */
export type Order = {
  doctorSlug: string;
  values: Omit<Row, 'id' | 'reference' | 'doctorId' | 'createdAt'>;
  phoneCap: boolean;
  /** Throws when the doctor cannot be booked then; returns what the chosen time implies for the row. */
  admit: (doctor: DoctorSchedule) => Partial<Pick<Row, 'arranged' | 'agreedByCall'>>;
};

export function assertBookable(doctor: DoctorSchedule, date: string, time: string, now: Date) {
  if (doctor.bookingMode !== 'online' || !isBookable(doctor, date, time, now)) {
    throw new AppError('SLOT_UNAVAILABLE');
  }
}

/** The first booking made with this request id. A repeat is a retry only if it is for the same person and doctor. */
async function findOriginal(db: Database, order: Order): Promise<Booked | null> {
  const record = await findByRequestId(db, order.values.requestId);
  if (!record) return null;
  if (record.appointment.phone !== order.values.phone || record.doctor.slug !== order.doctorSlug) {
    throw new AppError('STALE');
  }
  return { record, created: false };
}

/** Cap check and insert in one transaction, holding a lock on the phone number. */
function insertLocked(db: Database, doctor: DoctorSchedule, order: Order, row: Row, now: Date): Promise<Booked> {
  return db.transaction(async (tx) => {
    await lockPhone(tx, row.phone);
    // A retry that queued behind the original must see it before the cap is applied.
    const repeat = await findOriginal(tx, order);
    if (repeat) return repeat;
    if (order.phoneCap && (await countUpcoming(tx, row.phone, localNow(now))) >= MAX_UPCOMING_PER_PHONE) {
      throw new AppError('TOO_MANY_BOOKINGS');
    }
    const appointment = await insertAppointment(tx, row);
    const { slug, name, title } = doctor;
    return { record: { appointment, doctor: { slug, name, title } }, created: true };
  });
}

export async function placeOrder(
  db: Database,
  order: Order,
  now: Date,
  newReference: () => string = createReference,
): Promise<Booked> {
  const original = await findOriginal(db, order);
  if (original) return original;

  const [doctor] = await findSchedules(db, localNow(now).date, { slug: order.doctorSlug });
  if (!doctor) throw new AppError('NOT_FOUND');
  const base = { ...order.values, ...order.admit(doctor), doctorId: doctor.id, createdAt: now };

  for (let attempt = 1; ; attempt += 1) {
    try {
      return await insertLocked(db, doctor, order, { ...base, reference: newReference() }, now);
    } catch (error) {
      const constraint = violatedConstraint(error);
      if (!constraint) throw error;
      const repeat = await findOriginal(db, order);
      if (repeat) return repeat;
      if (constraint === 'appointments_slot_key') throw new AppError('SLOT_TAKEN');
      if (constraint !== 'appointments_reference_key' || attempt >= REFERENCE_ATTEMPTS) throw error;
    }
  }
}

/** The public booking: online hours only, a hidden doctor does not exist, three per phone. */
export function book(db: Database, input: BookingInput, now: Date, newReference?: () => string): Promise<Booked> {
  const { doctorSlug, consent: _consent, kk_hp: _trap, place, ...details } = input;
  const order: Order = {
    doctorSlug,
    values: { ...details, place: details.source === 'qr' ? place : null },
    phoneCap: true,
    admit: (doctor) => {
      if (!doctor.active) throw new AppError('NOT_FOUND');
      assertBookable(doctor, input.date, input.time, now);
      return {};
    },
  };
  return placeOrder(db, order, now, newReference);
}
