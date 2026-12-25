import type { Database } from '../../db/client.js';
import { isChangeable, strandedChecker } from './needs-call.js';
import type { AppointmentRecord } from './repository.js';

function toAppointment({ appointment, doctor }: AppointmentRecord, now: Date, needsCall: boolean) {
  return {
    reference: appointment.reference,
    status: appointment.status,
    date: appointment.date,
    time: appointment.time,
    patientName: appointment.patientName,
    visitType: appointment.visitType,
    doctor: { slug: doctor.slug, name: doctor.name, title: doctor.title },
    canChange: isChangeable(appointment, now),
    needsCall,
  };
}

export async function toPublic(db: Database, record: AppointmentRecord, now: Date) {
  const stranded = await strandedChecker(db, [record.appointment], now);
  return toAppointment(record, now, stranded(record.appointment));
}

export function toStaffRow(record: AppointmentRecord, now: Date, needsCall: boolean) {
  const row = record.appointment;
  return {
    ...toAppointment(record, now, needsCall),
    id: row.id,
    phone: row.phone,
    email: row.email,
    age: row.age,
    gender: row.gender,
    reason: row.reason,
    language: row.language,
    createdAt: row.createdAt.toISOString(),
    source: row.source,
    place: row.place,
    note: row.note,
    arranged: row.arranged,
  };
}

export async function toStaffRows(db: Database, records: AppointmentRecord[], now: Date) {
  const stranded = await strandedChecker(db, records.map((record) => record.appointment), now);
  return records.map((record) => toStaffRow(record, now, stranded(record.appointment)));
}
