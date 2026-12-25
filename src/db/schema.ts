import { sql } from 'drizzle-orm';
import {
  boolean, date, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid,
} from 'drizzle-orm/pg-core';

const id = () => uuid('id').primaryKey().defaultRandom();
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const day = (column: string) => date(column, { mode: 'string' });
const list = (column: string) => jsonb(column).$type<string[]>().notNull();

export const APPOINTMENT_STATUSES = ['booked', 'confirmed', 'completed', 'cancelled', 'no_show'] as const;
export const ACTIVE_STATUSES = ['booked', 'confirmed'] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];
export const STAFF_ROLES = ['admin', 'desk', 'doctor'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];
export type BookingSource = 'web' | 'qr' | 'phone' | 'walk_in';

export const specialities = pgTable('specialities', {
  slug: text('slug').primaryKey(),
  name: text('name').notNull(),
  sort: integer('sort').notNull(),
});

export const doctors = pgTable('doctors', {
  id: id(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  qualifications: list('qualifications'),
  title: text('title').notNull(),
  role: text('role'),
  specialities: list('specialities'),
  focus: list('focus'),
  background: list('background'),
  photo: text('photo'),
  bookingMode: text('booking_mode').$type<'online' | 'call'>().notNull(),
  active: boolean('active').notNull().default(true),
  sort: integer('sort').notNull(),
});

const doctorId = () =>
  uuid('doctor_id').notNull().references(() => doctors.id, { onDelete: 'cascade' });

export const sessions = pgTable(
  'sessions',
  {
    id: id(),
    doctorId: doctorId(),
    weekday: integer('weekday').notNull(),
    start: text('start_time').notNull(),
    end: text('end_time').notNull(),
  },
  (table) => [index('sessions_doctor_idx').on(table.doctorId)],
);

export const leaves = pgTable(
  'leaves',
  {
    id: id(),
    doctorId: doctorId(),
    from: day('from_date').notNull(),
    to: day('to_date').notNull(),
    start: text('start_time'),
    end: text('end_time'),
    note: text('note'),
  },
  (table) => [index('leaves_doctor_idx').on(table.doctorId, table.to)],
);

export const appointments = pgTable(
  'appointments',
  {
    id: id(),
    reference: text('reference').notNull(),
    requestId: uuid('request_id').notNull(),
    doctorId: uuid('doctor_id').notNull().references(() => doctors.id),
    date: day('date').notNull(),
    time: text('time').notNull(),
    patientName: text('patient_name').notNull(),
    phone: text('phone').notNull(),
    email: text('email'),
    age: integer('age'),
    gender: text('gender'),
    reason: text('reason'),
    visitType: text('visit_type').$type<'new' | 'follow_up'>().notNull(),
    language: text('language').notNull(),
    status: text('status').$type<AppointmentStatus>().notNull().default('booked'),
    createdAt: createdAt(),
    source: text('source').$type<BookingSource>().notNull().default('web'),
    place: text('place'),
    note: text('note'),
    arranged: boolean('arranged').notNull().default(false),
    /** Staff agreed this time while the doctor was call-only, so that mode does not strand it. */
    agreedByCall: boolean('agreed_by_call').notNull().default(false),
  },
  (table) => [
    uniqueIndex('appointments_slot_key')
      .on(table.doctorId, table.date, table.time)
      .where(sql`${table.status} <> 'cancelled'`),
    uniqueIndex('appointments_reference_key').on(table.reference),
    uniqueIndex('appointments_request_key').on(table.requestId),
    index('appointments_phone_idx').on(table.phone),
    index('appointments_date_idx').on(table.date, table.time),
  ],
);

export const enquiries = pgTable('enquiries', {
  id: id(),
  name: text('name').notNull(),
  phone: text('phone').notNull(),
  email: text('email'),
  topic: text('topic').notNull(),
  message: text('message').notNull(),
  status: text('status').notNull().default('new'),
  createdAt: createdAt(),
});

export const applications = pgTable('applications', {
  id: id(),
  name: text('name').notNull(),
  phone: text('phone').notNull(),
  email: text('email').notNull(),
  department: text('department').notNull(),
  qualification: text('qualification').notNull(),
  experienceYears: integer('experience_years').notNull(),
  message: text('message'),
  status: text('status').notNull().default('new'),
  createdAt: createdAt(),
});

export const feedback = pgTable('feedback', {
  id: id(),
  name: text('name').notNull(),
  rating: integer('rating').notNull(),
  message: text('message').notNull(),
  department: text('department'),
  mayPublish: boolean('may_publish').notNull(),
  status: text('status').notNull().default('new'),
  createdAt: createdAt(),
});

export const staff = pgTable('staff', {
  id: id(),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  role: text('role').$type<StaffRole>().notNull().default('desk'),
  passwordHash: text('password_hash').notNull(),
  createdAt: createdAt(),
  doctorId: uuid('doctor_id').references(() => doctors.id),
  active: boolean('active').notNull().default(true),
  /** Raised when an account is switched off, so its old sessions stay dead if it is switched on again. */
  sessionEpoch: integer('session_epoch').notNull().default(0),
});

export const rateLimits = pgTable(
  'rate_limits',
  {
    key: text('key').primaryKey(),
    count: integer('count').notNull(),
    resetAt: timestamp('reset_at', { withTimezone: true }).notNull(),
  },
  (table) => [index('rate_limits_reset_idx').on(table.resetAt)],
);
