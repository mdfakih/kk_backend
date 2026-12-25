import { and, eq, inArray, ne } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { ACTIVE_STATUSES, appointments } from '../../db/schema.js';
import { violatedConstraint } from '../../lib/db-errors.js';
import { AppError } from '../../lib/errors.js';
import { localNow } from '../../lib/time.js';
import { placeOrder } from '../appointments/booking.js';
import { toStaffRows } from '../appointments/mapper.js';
import { deskPlacement } from '../appointments/placement.js';
import { updateWhere, type AppointmentRecord } from '../appointments/repository.js';
import { findSchedules } from '../directory/repository.js';
import { getRecord } from './appointments.js';
import type { DeskBookingInput, DetailsInput, MoveInput } from './booking.schema.js';

async function toRow(db: Database, record: AppointmentRecord, now: Date) {
  const [row] = await toStaffRows(db, [record], now);
  return row;
}

/** A booking taken by phone or at the counter: confirmed at once, and families may share a phone. */
export async function createByDesk(db: Database, input: DeskBookingInput, now: Date) {
  const { doctorSlug, outsideHours, language = 'en', ...details } = input;
  const { record, created } = await placeOrder(
    db,
    {
      doctorSlug,
      values: { ...details, language, status: 'confirmed' },
      phoneCap: false,
      admit: (doctor) => deskPlacement(doctor, input, now),
    },
    now,
  );
  return { row: await toRow(db, record, now), created };
}

/** Why the screen's view of the row can no longer be moved, if it cannot. */
function assertMovable({ appointment }: AppointmentRecord, from: MoveInput['from']) {
  if (!(ACTIVE_STATUSES as readonly string[]).includes(appointment.status)) {
    throw new AppError('NOT_CHANGEABLE');
  }
  if (appointment.date !== from.date || appointment.time !== from.time) throw new AppError('STALE');
}

/** A single UPDATE: if the new slot is taken, the old one is untouched. */
export async function moveAppointment(db: Database, id: string, input: MoveInput, now: Date) {
  const record = await getRecord(db, id);
  assertMovable(record, input.from);
  const [doctor] = await findSchedules(db, localNow(now).date, { ids: [record.appointment.doctorId] });
  if (!doctor) throw new AppError('SLOT_UNAVAILABLE');
  const placement = deskPlacement(doctor, input, now);
  const unchanged = and(
    eq(appointments.id, id),
    eq(appointments.date, input.from.date),
    eq(appointments.time, input.from.time),
    inArray(appointments.status, [...ACTIVE_STATUSES]),
  );
  const change = { date: input.date, time: input.time, status: 'confirmed' as const, ...placement };
  const appointment = await updateWhere(db, unchanged, change).catch((error: unknown) => {
    if (violatedConstraint(error) === 'appointments_slot_key') throw new AppError('SLOT_TAKEN');
    throw error;
  });
  if (!appointment) {
    // Somebody else got there between the read and the write.
    assertMovable(await getRecord(db, id), input.from);
    throw new AppError('STALE');
  }
  return toRow(db, { ...record, appointment }, now);
}

export async function correctDetails(db: Database, id: string, change: DetailsInput, now: Date) {
  const record = await getRecord(db, id);
  const condition = and(eq(appointments.id, id), ne(appointments.status, 'cancelled'));
  const appointment = await updateWhere(db, condition, change);
  if (!appointment) throw new AppError('NOT_CHANGEABLE');
  return toRow(db, { ...record, appointment }, now);
}
