import { createApp } from './app.js';
import { loadEnv } from './config/env.js';
import { connect } from './db/client.js';

export async function bootstrap(source: Record<string, string | undefined> = process.env) {
  const env = loadEnv(source);
  const connection = await connect(env.DATABASE_URL, env.LOCAL_DATABASE === 'memory');
  const app = createApp({ db: connection.db, env, now: () => new Date() });
  return { env, connection, app };
}
