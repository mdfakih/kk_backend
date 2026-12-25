import { success } from '../../lib/envelope.js';
import { router, type Deps } from '../../lib/router.js';
import { parseBody } from '../../lib/validate.js';
import type { Limiter } from '../../middleware/rate-limit.js';
import { book } from './booking.js';
import { cancel, lookup, reschedule } from './manage.js';
import { toPublic } from './mapper.js';
import { bookingSchema, identitySchema, rescheduleSchema } from './schema.js';

export function appointmentRoutes({ db, env, now }: Deps, limiter: Limiter) {
  const booking = limiter.perIp({
    bucket: 'book', limit: env.RATE_BOOKINGS_PER_HOUR, windowSeconds: 3600,
  });
  const daily = limiter.perIp({
    bucket: 'book-day', limit: env.RATE_BOOKINGS_PER_DAY, windowSeconds: 86_400,
  });
  const manage = limiter.perIp({
    bucket: 'manage', limit: env.RATE_MANAGE_PER_15_MIN, windowSeconds: 900,
  });

  return router()
    .post('/appointments', booking, daily, async (c) => {
      const input = await parseBody(c, bookingSchema);
      const at = now();
      const { record, created } = await book(db, input, at);
      return c.json(success(await toPublic(db, record, at)), created ? 201 : 200);
    })
    .post('/appointments/lookup', manage, async (c) => {
      const record = await lookup(db, await parseBody(c, identitySchema));
      return c.json(success(await toPublic(db, record, now())));
    })
    .post('/appointments/cancel', manage, async (c) => {
      const record = await cancel(db, await parseBody(c, identitySchema), now());
      return c.json(success(await toPublic(db, record, now())));
    })
    .post('/appointments/reschedule', manage, async (c) => {
      const record = await reschedule(db, await parseBody(c, rescheduleSchema), now());
      return c.json(success(await toPublic(db, record, now())));
    });
}
