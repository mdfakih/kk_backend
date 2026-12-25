const DEFINITIONS = {
  VALIDATION: [400, 'Please check the details and try again.'],
  UNAUTHENTICATED: [401, 'Please sign in.'],
  FORBIDDEN: [403, 'This request is not allowed.'],
  NOT_FOUND: [404, 'Not found.'],
  SLOT_TAKEN: [409, 'That time has just been booked. Please choose another.'],
  SLOT_UNAVAILABLE: [409, 'That time is not available for online booking.'],
  NOT_CHANGEABLE: [409, 'This appointment can no longer be changed.'],
  STALE: [409, 'This appointment has moved since you loaded it. Please refresh.'],
  EMAIL_TAKEN: [409, 'Another account already uses this email.'],
  TOO_MANY_BOOKINGS: [429, 'This phone number already has the maximum number of upcoming appointments.'],
  RATE_LIMITED: [429, 'Too many attempts. Please wait a while and try again.'],
  INTERNAL: [500, 'Something went wrong. Please try again.'],
} as const;

export type ErrorCode = keyof typeof DEFINITIONS;
export type FieldCode = 'required' | 'invalid' | 'too_long' | 'out_of_range';
export type Fields = Record<string, FieldCode>;

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: (typeof DEFINITIONS)[ErrorCode][0];
  readonly fields: Fields | undefined;

  constructor(code: ErrorCode, options: { message?: string; fields?: Fields } = {}) {
    super(options.message ?? DEFINITIONS[code][1]);
    this.name = 'AppError';
    this.code = code;
    this.status = DEFINITIONS[code][0];
    this.fields = options.fields;
  }
}
