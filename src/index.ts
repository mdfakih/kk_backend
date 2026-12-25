import type { Hono } from 'hono';
import { bootstrap } from './bootstrap.js';
import type { AppEnv } from './lib/router.js';

/** Serverless entry point. Migrations and seeding are run separately (npm run db:migrate, db:seed). */
const app: Hono<AppEnv> = (await bootstrap()).app;

export default app;
