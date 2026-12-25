import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema.js';

export type Database = PgDatabase<PgQueryResultHKT, typeof schema>;
export type Connection = {
  db: Database;
  migrate: (migrationsFolder?: string) => Promise<void>;
  close: () => Promise<void>;
};

export const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../drizzle', import.meta.url));
export const LOCAL_DATA_DIR = fileURLToPath(new URL('../../.data/pg', import.meta.url));

export function connectPostgres(connectionString: string): Connection {
  const pool = new pg.Pool({ connectionString, max: 5, connectionTimeoutMillis: 10_000 });
  // An idle client dropping must not crash the process; the next query reconnects.
  pool.on('error', () => console.error(JSON.stringify({ level: 'error', code: 'PG_IDLE_CLIENT' })));
  const db = drizzle(pool, { schema });
  return {
    db,
    migrate: async (migrationsFolder = MIGRATIONS_FOLDER) => {
      const { migrate } = await import('drizzle-orm/node-postgres/migrator');
      await migrate(db, { migrationsFolder });
    },
    close: () => pool.end(),
  };
}

/** Embedded Postgres for development and tests. Without a directory it lives in memory. */
export async function connectEmbedded(dataDir?: string): Promise<Connection> {
  const { PGlite } = await import('@electric-sql/pglite');
  const { drizzle: embedded } = await import('drizzle-orm/pglite');
  if (dataDir) await mkdir(dataDir, { recursive: true });
  const client = new PGlite(dataDir);
  await client.waitReady;
  const db = embedded(client, { schema });
  return {
    db,
    migrate: async (migrationsFolder = MIGRATIONS_FOLDER) => {
      const { migrate } = await import('drizzle-orm/pglite/migrator');
      await migrate(db, { migrationsFolder });
    },
    close: () => client.close(),
  };
}

export function connect(databaseUrl: string | undefined, inMemory = false): Promise<Connection> {
  return databaseUrl
    ? Promise.resolve(connectPostgres(databaseUrl))
    : connectEmbedded(inMemory ? undefined : LOCAL_DATA_DIR);
}
