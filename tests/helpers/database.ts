import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { connectEmbedded, connectPostgres, type Connection } from '../../src/db/client.js';

/**
 * In-memory PGlite by default. With TEST_DATABASE_URL, each test file gets its own throwaway
 * database on that server (the role needs CREATEDB), so nothing existing is ever touched.
 */
export async function openTestDatabase(): Promise<Connection> {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    const embedded = await connectEmbedded();
    await embedded.migrate();
    return embedded;
  }
  const name = `kazi_test_${randomBytes(6).toString('hex')}`;
  const admin = async (statement: string) => {
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    try {
      await client.query(statement);
    } finally {
      await client.end();
    }
  };
  await admin(`CREATE DATABASE ${name}`);
  const target = new URL(url);
  target.pathname = `/${name}`;
  const connection = connectPostgres(target.toString());
  await connection.migrate();
  return {
    ...connection,
    close: async () => {
      await connection.close();
      await admin(`DROP DATABASE ${name} WITH (FORCE)`);
    },
  };
}
