import { z } from 'zod';
import { APPOINTMENT_STATUSES } from '../../db/schema.js';
import { date, optional, queryInteger, text, time } from '../../lib/fields.js';
import { quarterHour } from './booking.schema.js';

export const loginSchema = z.object({
  email: text(120).transform((value) => value.toLowerCase()),
  password: z.string().min(1).max(200),
});

const paging = { page: queryInteger(1, 100_000, 1), limit: queryInteger(1, 100, 25) };

export const appointmentsQuery = z.object({
  from: optional(date),
  to: optional(date),
  status: optional(z.enum(APPOINTMENT_STATUSES)),
  doctor: optional(text(120)),
  q: optional(text(120)),
  needsCall: optional(z.enum(['true', 'false'])),
  ...paging,
});

export const statusSchema = z.object({
  status: z.enum(APPOINTMENT_STATUSES),
  /** The status the screen showed. */
  was: z.enum(APPOINTMENT_STATUSES).optional(),
  date,
  time,
});

export const doctorPatchSchema = z
  .object({ active: z.boolean().optional(), bookingMode: z.enum(['online', 'call']).optional() })
  .refine((value) => value.active !== undefined || value.bookingMode !== undefined);

const session = z
  .object({ weekday: z.number().int().min(1).max(7), start: quarterHour, end: quarterHour })
  .refine((value) => value.end > value.start, { path: ['end'] });

type Hours = z.output<typeof session>;

const overlaps = (list: Hours[]) =>
  list.some((a, i) =>
    list.some((b, j) => j > i && a.weekday === b.weekday && a.start < b.end && b.start < a.end),
  );

export const sessionsSchema = z.object({
  sessions: z.array(session).max(21).refine((list) => !overlaps(list)),
});

export const leaveSchema = z
  .object({
    from: date,
    to: date,
    start: optional(time),
    end: optional(time),
    note: optional(text(120)),
  })
  .refine((value) => value.to >= value.from, { path: ['to'] })
  .refine((value) => !value.start === !value.end, { path: ['end'] })
  .refine((value) => !value.start || !value.end || value.end > value.start, { path: ['end'] });

export const INBOX_TYPES = ['enquiry', 'application', 'feedback'] as const;
export type InboxType = (typeof INBOX_TYPES)[number];

const MESSAGE_STATUSES = ['new', 'in_progress', 'closed'] as const;
export const INBOX_STATUSES: Record<InboxType, readonly [string, ...string[]]> = {
  enquiry: MESSAGE_STATUSES,
  application: MESSAGE_STATUSES,
  feedback: ['new', 'approved', 'hidden'],
};

export const inboxQuery = z.object({
  type: z.enum(INBOX_TYPES),
  status: optional(text(40)),
  ...paging,
});

export type AppointmentsQuery = z.output<typeof appointmentsQuery>;
export type StatusInput = z.output<typeof statusSchema>;
export type LeaveInput = z.output<typeof leaveSchema>;
