import { z } from 'zod';
import { clearable, date, email, integer, name, optional, phone, text, time } from '../../lib/fields.js';
import { toMinutes } from '../../lib/time.js';
import { bookingFields, GENDERS, LANGUAGES } from '../appointments/schema.js';

export const quarterHour = time.refine((value) => toMinutes(value) % 15 === 0);
const outsideHours = z.boolean().optional();
/** "Other short text" in the contract, so 120 characters. */
const note = text(120);

export const deskBookingSchema = z.object({
  ...bookingFields,
  time: quarterHour,
  note: optional(note),
  language: optional(z.enum(LANGUAGES)),
  source: z.enum(['phone', 'walk_in']),
  outsideHours,
});

export const moveSchema = z.object({
  date,
  time: quarterHour,
  from: z.object({ date, time }),
  outsideHours,
});

export const detailsSchema = z
  .object({
    patientName: name.optional(),
    phone: phone.optional(),
    email: clearable(email),
    age: clearable(integer(0, 120)),
    gender: clearable(z.enum(GENDERS)),
    reason: clearable(text(500)),
    note: clearable(note),
  })
  .refine((value) => Object.values(value).some((field) => field !== undefined));

export type DeskBookingInput = z.output<typeof deskBookingSchema>;
export type MoveInput = z.output<typeof moveSchema>;
export type DetailsInput = z.output<typeof detailsSchema>;
