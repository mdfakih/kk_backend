import { randomUUID } from 'node:crypto';
import { MONDAY } from './fixtures.js';

/** A desk booking body; `asha` sits 10:00-11:00 and 18:00-19:00 on the harness Monday. */
export const deskBooking = (overrides: Record<string, unknown> = {}) => ({
  requestId: randomUUID(),
  doctorSlug: 'asha',
  date: MONDAY,
  time: '10:00',
  patientName: 'Desk Patient',
  phone: '9876543210',
  visitType: 'new',
  source: 'phone',
  ...overrides,
});
