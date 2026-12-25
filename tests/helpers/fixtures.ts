import type { Directory } from '../../src/db/seed.js';

const person = (slug: string, speciality: string) => ({
  slug,
  name: `Dr. ${slug}`,
  qualifications: ['MBBS'],
  title: 'Consultant',
  role: null,
  specialities: [speciality],
  focus: [],
  background: [],
  photo: null,
});

const weekdays = (start: string, end: string, days = [1, 2, 3, 4, 5, 6]) =>
  days.map((weekday) => ({ weekday, start, end }));

/** `asha` sits twice on Monday, `bina` once, `call-only` never takes online bookings. */
export const directory: Directory = {
  specialities: [
    { slug: 'surgery', name: 'Surgery' },
    { slug: 'heart', name: 'Heart' },
  ],
  doctors: [
    {
      ...person('asha', 'surgery'),
      bookingMode: 'online',
      sessions: [...weekdays('10:00', '11:00'), ...weekdays('18:00', '19:00', [1])],
    },
    { ...person('bina', 'heart'), bookingMode: 'online', sessions: weekdays('09:00', '10:00') },
    { ...person('call-only', 'heart'), bookingMode: 'call', sessions: [] },
  ],
};

/** Monday 28 December 2026, 08:00 in India. */
export const START = '2026-12-28T08:00:00+05:30';
export const MONDAY = '2026-12-28';
export const TUESDAY = '2026-12-29';
export const SUNDAY = '2027-01-03';

export const ADMIN = { email: 'admin@example.org', password: 'correct-horse-battery', name: 'Admin' };
