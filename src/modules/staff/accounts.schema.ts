import { z } from 'zod';
import { STAFF_ROLES } from '../../db/schema.js';
import { email, name, optional, text } from '../../lib/fields.js';

const newPassword = z.string().min(10).max(200);

export const passwordSchema = z.object({ current: z.string().min(1).max(200), next: newPassword });

export const newAccountSchema = z
  .object({ name, email, role: z.enum(STAFF_ROLES), doctorSlug: optional(text(120)), password: newPassword })
  // Needed for a doctor, refused for everybody else.
  .refine((value) => (value.role === 'doctor') === (value.doctorSlug !== undefined), { path: ['doctorSlug'] });

export const accountPatchSchema = z
  .object({ name: name.optional(), active: z.boolean().optional(), password: newPassword.optional() })
  .refine((value) => Object.values(value).some((field) => field !== undefined));

export type PasswordInput = z.output<typeof passwordSchema>;
export type NewAccountInput = z.output<typeof newAccountSchema>;
export type AccountPatch = z.output<typeof accountPatchSchema>;
