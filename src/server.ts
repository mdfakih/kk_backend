import { existsSync } from 'node:fs';
import { serve } from '@hono/node-server';
import { bootstrap } from './bootstrap.js';
import { seed } from './db/seed.js';

if (existsSync('.env')) process.loadEnvFile('.env');
const { env, connection, app } = await bootstrap();

// The embedded database allows one process at a time, so prepare it here rather than separately.
if (!env.DATABASE_URL) {
  await connection.migrate();
  await seed(connection.db, env);
}

const server = serve({ fetch: app.fetch, port: env.PORT }, ({ port }) => {
  console.log(`API listening on http://localhost:${port}/api/v1`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    server.close();
    void connection.close().finally(() => process.exit(0));
  });
}
