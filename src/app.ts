import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { bodyLimit } from 'hono/body-limit';
import { routePath } from 'hono/route';
import { secureHeaders } from 'hono/secure-headers';
import { success, failure } from './lib/envelope.js';
import { AppError } from './lib/errors.js';
import { errorCode, logError } from './lib/log.js';
import { router, type Deps } from './lib/router.js';
import { gateway } from './middleware/client-ip.js';
import { createLimiter } from './middleware/rate-limit.js';
import { appointmentRoutes } from './modules/appointments/routes.js';
import { availabilityRoutes } from './modules/availability/routes.js';
import { directoryRoutes } from './modules/directory/routes.js';
import { messageRoutes } from './modules/messages/routes.js';
import { staffRoutes } from './modules/staff/routes.js';

const MAX_BODY_BYTES = 32 * 1024;

export function createApp(deps: Deps) {
  const app = router();
  const limiter = createLimiter(deps);

  app.onError((error, c) => {
    if (error instanceof AppError) return c.json(failure(error), error.status);
    logError({
      requestId: c.get('requestId'),
      method: c.req.method,
      route: routePath(c, -1),
      code: errorCode(error),
    });
    const internal = new AppError('INTERNAL');
    return c.json(failure(internal), internal.status);
  });
  app.notFound((c) => c.json(failure(new AppError('NOT_FOUND')), 404));

  app.use(async (c, next) => {
    c.set('requestId', randomUUID());
    await next();
    c.header('x-request-id', c.get('requestId'));
    c.header('cache-control', 'no-store');
  });
  app.use(secureHeaders());
  app.use(gateway(deps.env));
  app.use(
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: () => {
        throw new AppError('VALIDATION', { message: 'The request is too large.' });
      },
    }),
  );

  const api = router();
  api.get('/health', (c) => c.json(success({ status: 'ok' })));
  api.get('/health/db', async (c) => {
    await deps.db.execute(sql`select 1`);
    return c.json(success({ status: 'ok' }));
  });
  api.route('/', directoryRoutes(deps));
  api.route('/', availabilityRoutes(deps));
  api.route('/', appointmentRoutes(deps, limiter));
  api.route('/', messageRoutes(deps, limiter));
  api.route('/staff', staffRoutes(deps, limiter));
  app.route('/api/v1', api);

  return app;
}
