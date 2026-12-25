import { existsSync } from 'node:fs';
import { loadEnv, type Env } from '../../config/env.js';
import { errorCode } from '../../lib/log.js';
import { connect, type Connection } from '../client.js';

export async function runTask(
  task: (connection: Connection, env: Env) => Promise<void>,
): Promise<void> {
  if (existsSync('.env')) process.loadEnvFile('.env');
  // Database tasks do not sign anything, so missing application secrets are not worth a warning.
  const env = loadEnv(process.env, () => {});
  const connection = await connect(env.DATABASE_URL);
  try {
    await task(connection, env);
    console.log('Done.');
  } catch (error) {
    console.error(`Failed with code ${errorCode(error)}.`);
    process.exitCode = 1;
  } finally {
    await connection.close();
  }
}
