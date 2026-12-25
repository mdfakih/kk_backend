import { z } from 'zod';
import {
  consent, email, honeypot, integer, name, optional, phone, text,
} from '../../lib/fields.js';

export const enquirySchema = z.object({
  name,
  phone,
  email: optional(email),
  topic: z.enum(['general', 'health-check', 'insurance', 'callback', 'records']),
  message: text(1500),
  consent,
  kk_hp: honeypot,
});

export const applicationSchema = z.object({
  name,
  phone,
  email,
  department: text(120),
  qualification: text(120),
  experienceYears: integer(0, 60),
  message: optional(text(1500)),
  consent,
  kk_hp: honeypot,
});

export const feedbackSchema = z.object({
  name,
  rating: integer(1, 5),
  message: text(1500),
  department: optional(text(120)),
  mayPublish: z.boolean(),
  kk_hp: honeypot,
});
