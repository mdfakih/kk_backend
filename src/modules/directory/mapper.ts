import type { DoctorSchedule } from './repository.js';

export function toDoctor(row: DoctorSchedule) {
  return {
    slug: row.slug,
    name: row.name,
    qualifications: row.qualifications,
    title: row.title,
    role: row.role,
    specialities: row.specialities,
    focus: row.focus,
    background: row.background,
    photo: row.photo,
    bookingMode: row.bookingMode,
    sessions: row.sessions,
  };
}

export const toStaffDoctor = (row: DoctorSchedule) => ({
  ...toDoctor(row),
  id: row.id,
  active: row.active,
});
