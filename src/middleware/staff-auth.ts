import { eq } from 'drizzle-orm';
import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { sign, verify } from 'hono/jwt';
import { staff } from '../db/schema.js';
import { AppError } from '../lib/errors.js';
import { logEvent } from '../lib/log.js';
import type { AppEnv, Deps, SessionUser } from '../lib/router.js';
import { sessionMark } from '../lib/secrets.js';
import { requireUuid } from '../lib/validate.js';
import { findAccounts, toSessionUser } from '../modules/staff/users.js';

export const COOKIE_NAME = 'kk_staff';
const LIFETIME_SECONDS = 8 * 60 * 60;

const cookieOptions = (deps: Deps) =>
  ({ path: '/', httpOnly: true, sameSite: 'Strict', secure: deps.env.isProduction }) as const;

type Session = { id: string; mark: string };

export async function startSession(c: Context, deps: Deps, { id, mark }: Session): Promise<void> {
  const issued = Math.floor(deps.now().getTime() / 1000);
  const token = await sign(
    { sub: id, mark, iat: issued, exp: issued + LIFETIME_SECONDS },
    deps.env.JWT_SECRET,
    'HS256',
  );
  setCookie(c, COOKIE_NAME, token, { ...cookieOptions(deps), maxAge: LIFETIME_SECONDS });
}

export function endSession(c: Context, deps: Deps): void {
  deleteCookie(c, COOKIE_NAME, cookieOptions(deps));
}

async function readSession(token: string, deps: Deps): Promise<Session> {
  // Expiry is checked against the injected clock rather than by the library.
  const payload = await verify(token, deps.env.JWT_SECRET, {
    alg: 'HS256',
    exp: false,
    iat: false,
    nbf: false,
  }).catch(() => null);
  const { sub, mark, exp } = payload ?? {};
  const expired = typeof exp !== 'number' || exp * 1000 <= deps.now().getTime();
  if (expired || typeof sub !== 'string' || typeof mark !== 'string') throw new AppError('UNAUTHENTICATED');
  return { id: requireUuid(sub), mark };
}

async function currentStaff(c: Context, deps: Deps): Promise<SessionUser> {
  const token = getCookie(c, COOKIE_NAME);
  if (!token) throw new AppError('UNAUTHENTICATED');
  const { id, mark } = await readSession(token, deps);
  const [row] = await findAccounts(deps.db, eq(staff.id, id));
  // A session made before the last password change, or for a switched-off account, no longer counts.
  if (!row || !row.active || sessionMark(row.passwordHash, row.sessionEpoch) !== mark) {
    throw new AppError('UNAUTHENTICATED');
  }
  return toSessionUser(row);
}

/** Session cookie for every call, plus a custom header on writes as CSRF defence in depth. */
export function requireStaff(deps: Deps): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    c.set('staff', await currentStaff(c, deps));
    const isWrite = !['GET', 'HEAD'].includes(c.req.method);
    if (isWrite && c.req.header('x-requested-with') !== 'kk-staff') throw new AppError('FORBIDDEN');
    await next();
    if (isWrite) {
      const { method, path } = c.req;
      logEvent('staff-write', { requestId: c.get('requestId'), staffId: c.get('staff').id, method, path, status: c.res.status });
    }
  };
}
