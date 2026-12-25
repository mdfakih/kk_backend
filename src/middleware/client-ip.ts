import { getConnInfo } from '@hono/node-server/conninfo';
import type { Context, MiddlewareHandler } from 'hono';
import type { Env } from '../config/env.js';
import { AppError } from '../lib/errors.js';
import { networkOf } from '../lib/network.js';
import type { AppEnv } from '../lib/router.js';
import { safeEqual } from '../lib/secrets.js';

function hasProxySecret(c: Context, env: Env): boolean {
  const provided = c.req.header('x-proxy-secret');
  return provided !== undefined && safeEqual(provided, env.PROXY_SECRET);
}

function connectionIp(c: Context, env: Env): string {
  // Vercel overwrites x-real-ip itself, so a caller cannot forge it there.
  if (env.onVercel) return c.req.header('x-real-ip') ?? 'unknown';
  try {
    return getConnInfo(c).remote.address ?? 'unknown';
  } catch {
    // No socket at all (in-process requests from tests).
    return 'unknown';
  }
}

/** Refuses direct callers in production and works out whose address to rate limit. */
export function gateway(env: Env): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const trusted = hasProxySecret(c, env);
    const isHealth = c.req.path === '/api/v1/health' && ['GET', 'HEAD'].includes(c.req.method);
    if (env.isProduction && !trusted && !isHealth) throw new AppError('FORBIDDEN');
    const forwarded = trusted ? c.req.header('x-client-ip')?.trim() : undefined;
    c.set('clientIp', networkOf(forwarded || connectionIp(c, env)));
    await next();
  };
}
