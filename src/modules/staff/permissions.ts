import type { MiddlewareHandler } from 'hono';
import type { AppointmentStatus, StaffRole } from '../../db/schema.js';
import { AppError } from '../../lib/errors.js';
import type { AppEnv, SessionUser } from '../../lib/router.js';

/*
 * The one place that says who may do what (see the table in docs/API.md). Routes name a
 * permission; queries take `doctorScope` so a doctor only ever reaches their own rows.
 */
const ALL: readonly StaffRole[] = ['admin', 'desk', 'doctor'];
const OFFICE: readonly StaffRole[] = ['admin', 'desk'];

const PERMISSIONS = {
  'appointments.read': ALL,
  'appointments.mark': ALL,
  'appointments.manage': OFFICE,
  leave: ALL,
  'doctors.read': ALL,
  'doctors.write': OFFICE,
  messages: OFFICE,
  accounts: ['admin'],
} as const satisfies Record<string, readonly StaffRole[]>;

export type Permission = keyof typeof PERMISSIONS;

export function may(user: SessionUser, permission: Permission): boolean {
  return (PERMISSIONS[permission] as readonly StaffRole[]).includes(user.role);
}

export function allow(permission: Permission): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (!may(c.get('staff'), permission)) throw new AppError('FORBIDDEN');
    await next();
  };
}

const MARKS: readonly AppointmentStatus[] = ['confirmed', 'completed', 'no_show'];

/** Marking a visit is open to doctors; cancelling or undoing a confirmation is managing it. */
export function assertMaySetStatus(user: SessionUser, status: AppointmentStatus): void {
  if (!MARKS.includes(status) && !may(user, 'appointments.manage')) throw new AppError('FORBIDDEN');
}

/** An id no doctor has: a doctor account without a doctor sees nothing rather than everything. */
const NOBODY = '00000000-0000-0000-0000-000000000000';

/** The only doctor whose data this account may reach, or undefined for no limit. */
export function doctorScope(user: SessionUser): string | undefined {
  return user.role === 'doctor' ? (user.doctorId ?? NOBODY) : undefined;
}
