import { z } from 'zod';
import {
  consent, date, email, honeypot, integer, name, optional, phone, text, time,
} from '../../lib/fields.js';

export const GENDERS = ['female', 'male', 'other', 'undisclosed'] as const;
export const VISIT_TYPES = ['new', 'follow_up'] as const;
export const LANGUAGES = ['en', 'hi', 'mr', 'ur'] as const;

/** What both the public form and the desk send about a booking. */
export const bookingFields = {
  requestId: z.uuid(),
  doctorSlug: text(120),
  date,
  time,
  patientName: name,
  phone,
  email: optional(email),
  age: optional(integer(0, 120)),
  gender: optional(z.enum(GENDERS)),
  reason: optional(text(500)),
  visitType: z.enum(VISIT_TYPES),
};

export const bookingSchema = z.object({
  ...bookingFields,
  language: z.enum(LANGUAGES),
  consent,
  kk_hp: honeypot,
  // Tracking only: a bad value is dropped, never a reason to refuse a patient.
  source: z.enum(['web', 'qr']).default('web').catch('web'),
  place: z.string().trim().regex(/^[a-z0-9-]{1,40}$/).optional().catch(undefined),
});

export const identitySchema = z.object({
  reference: text(40).transform((value) => value.toUpperCase()),
  phone,
});

export const rescheduleSchema = identitySchema.extend({ date, time });

export type BookingInput = z.output<typeof bookingSchema>;
export type Identity = z.output<typeof identitySchema>;
export type RescheduleInput = z.output<typeof rescheduleSchema>;
