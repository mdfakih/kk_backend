import { z } from 'zod';
import { success } from '../../lib/envelope.js';
import { date, optional, queryInteger, text } from '../../lib/fields.js';
import { router, type Deps } from '../../lib/router.js';
import { parseQuery } from '../../lib/validate.js';
import { doctorAvailability, nextAvailable } from './service.js';

export const rangeQuery = z.object({ from: optional(date), days: queryInteger(1, 31, 14) });
const nextQuery = z.object({ speciality: optional(text(120)) });

export function availabilityRoutes({ db, now }: Deps) {
  return router()
    .get('/doctors/:slug/availability', async (c) => {
      const { from, days } = parseQuery(c, rangeQuery);
      return c.json(success(await doctorAvailability(db, now(), c.req.param('slug'), from, days)));
    })
    .get('/availability/next', async (c) => {
      const { speciality } = parseQuery(c, nextQuery);
      return c.json(success(await nextAvailable(db, now(), speciality)));
    });
}
