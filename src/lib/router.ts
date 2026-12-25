/*
 * Hono is re-exported here on purpose. Vercel picks the first entry file that imports the
 * framework package directly, and looks at src/app.ts before src/index.ts.
 */
import { Hono } from 'hono';
import type { Env } from '../config/env.js';
import type { Database } from '../db/client.js';
import type { StaffRole } from '../db/schema.js';

export type Deps = { db: Database; env: Env; now: () => Date };
export type StaffUser = {
  id: string;
  name: string;
  email: string;
  role: StaffRole;
  doctor: { slug: string; name: string } | null;
};
/** The signed-in account. `doctorId` drives the doctor scope and is never sent out. */
export type SessionUser = StaffUser & { doctorId: string | null };
export type AppEnv = { Variables: { requestId: string; clientIp: string; staff: SessionUser } };

export const router = () => new Hono<AppEnv>();
export type Router = ReturnType<typeof router>;
