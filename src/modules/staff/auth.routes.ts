import { success } from '../../lib/envelope.js';
import { AppError } from '../../lib/errors.js';
import { logEvent } from '../../lib/log.js';
import { router, type Deps } from '../../lib/router.js';
import { parseBody } from '../../lib/validate.js';
import type { Limiter } from '../../middleware/rate-limit.js';
import { endSession, requireStaff, startSession } from '../../middleware/staff-auth.js';
import { changeOwnPassword } from './accounts.js';
import { passwordSchema } from './accounts.schema.js';
import { authenticate } from './auth.js';
import { loginSchema } from './schema.js';
import { toStaffUser } from './users.js';

/**
 * A stranger uses up the tries of their own address. The limit per email is far higher: it stops
 * guessing from many addresses, but keeps it costly to lock a colleague out on purpose.
 */
const EMAIL_LIMIT_FACTOR = 50;

export function authRoutes(deps: Deps, limiter: Limiter) {
  const rule = { limit: deps.env.RATE_LOGIN_PER_15_MIN, windowSeconds: 900 };
  const perIp = limiter.perIp({ ...rule, bucket: 'login-ip' });
  const perEmail = (email: string) =>
    limiter.hit({ ...rule, limit: rule.limit * EMAIL_LIMIT_FACTOR, bucket: 'login-email' }, email);
  const perAccount = (id: string) => limiter.hit({ ...rule, bucket: 'own-password' }, id);
  const staffOnly = requireStaff(deps);

  return router()
    .post('/login', perIp, async (c) => {
      const { email, password } = await parseBody(c, loginSchema);
      await perEmail(email);
      const { user, mark } = await authenticate(deps.db, email, password).catch((error: unknown) => {
        if (error instanceof AppError) logEvent('login-failed', { requestId: c.get('requestId') });
        throw error;
      });
      await startSession(c, deps, { id: user.id, mark });
      return c.json(success(toStaffUser(user)));
    })
    .post('/password', staffOnly, async (c) => {
      const input = await parseBody(c, passwordSchema);
      const { id } = c.get('staff');
      await perAccount(id);
      const mark = await changeOwnPassword(deps.db, id, input);
      await startSession(c, deps, { id, mark });
      return c.json(success({ ok: true }));
    })
    .post('/logout', staffOnly, (c) => {
      endSession(c, deps);
      return c.json(success({ ok: true }));
    })
    .get('/me', staffOnly, (c) => c.json(success(toStaffUser(c.get('staff')))));
}
