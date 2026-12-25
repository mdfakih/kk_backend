import { success } from '../../lib/envelope.js';
import { router, type Deps } from '../../lib/router.js';
import { parseBody } from '../../lib/validate.js';
import type { Limiter } from '../../middleware/rate-limit.js';
import { addApplication, addEnquiry, addFeedback, publishedFeedback } from './repository.js';
import { applicationSchema, enquirySchema, feedbackSchema } from './schema.js';

export function messageRoutes({ db, env, now }: Deps, limiter: Limiter) {
  const forms = limiter.perIp({
    bucket: 'forms', limit: env.RATE_FORMS_PER_HOUR, windowSeconds: 3600,
  });
  const received = success({ received: true });

  return router()
    .post('/enquiries', forms, async (c) => {
      const { consent: _consent, kk_hp: _trap, ...input } = await parseBody(c, enquirySchema);
      await addEnquiry(db, { ...input, createdAt: now() });
      return c.json(received, 201);
    })
    .post('/applications', forms, async (c) => {
      const { consent: _consent, kk_hp: _trap, ...input } = await parseBody(c, applicationSchema);
      await addApplication(db, { ...input, createdAt: now() });
      return c.json(received, 201);
    })
    .post('/feedback', forms, async (c) => {
      const { kk_hp: _trap, ...input } = await parseBody(c, feedbackSchema);
      await addFeedback(db, { ...input, createdAt: now() });
      return c.json(received, 201);
    })
    .get('/feedback', async (c) => c.json(success(await publishedFeedback(db))));
}
