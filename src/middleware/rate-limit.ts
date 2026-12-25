import { lt, sql } from 'drizzle-orm';
import type { MiddlewareHandler } from 'hono';
import { rateLimits } from '../db/schema.js';
import { AppError } from '../lib/errors.js';
import type { AppEnv, Deps } from '../lib/router.js';
import { sha256 } from '../lib/secrets.js';

export type Rule = { bucket: string; limit: number; windowSeconds: number };

const PRUNE_EVERY_MS = 60_000;

export function createLimiter({ db, now }: Deps) {
  let lastPrune = 0;

  async function prune(at: Date) {
    if (at.getTime() - lastPrune < PRUNE_EVERY_MS) return;
    lastPrune = at.getTime();
    await db.delete(rateLimits).where(lt(rateLimits.resetAt, at));
  }

  /** One atomic upsert per hit, so the count holds across instances. Keys are hashed: no IPs or emails stored. */
  async function hit(rule: Rule, subject: string): Promise<void> {
    const at = now();
    const key = `${rule.bucket}:${sha256(subject).toString('base64url')}`;
    const expired = sql`${rateLimits.resetAt} <= ${at.toISOString()}::timestamptz`;
    const resetAt = new Date(at.getTime() + rule.windowSeconds * 1000);
    await prune(at);
    const [row] = await db
      .insert(rateLimits)
      .values({ key, count: 1, resetAt })
      .onConflictDoUpdate({
        target: rateLimits.key,
        set: {
          count: sql`case when ${expired} then 1 else ${rateLimits.count} + 1 end`,
          resetAt: sql`case when ${expired} then ${resetAt.toISOString()}::timestamptz else ${rateLimits.resetAt} end`,
        },
      })
      .returning({ count: rateLimits.count });
    if (!row || row.count > rule.limit) throw new AppError('RATE_LIMITED');
  }

  const perIp =
    (rule: Rule): MiddlewareHandler<AppEnv> =>
    async (c, next) => {
      await hit(rule, c.get('clientIp'));
      await next();
    };

  return { hit, perIp };
}

export type Limiter = ReturnType<typeof createLimiter>;
