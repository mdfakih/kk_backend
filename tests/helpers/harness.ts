import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { createApp } from '../../src/app.js';
import { loadEnv } from '../../src/config/env.js';
import { doctors, staff } from '../../src/db/schema.js';
import { seedDirectory } from '../../src/db/seed.js';
import { hashPassword } from '../../src/lib/secrets.js';
import { openTestDatabase } from './database.js';
import { ADMIN, directory, MONDAY, START } from './fixtures.js';

export const PROXY_SECRET = 'test-proxy-secret-test-proxy-secret';
const JWT_SECRET = 'test-jwt-secret-test-jwt-secret-test';

const TABLES =
  'specialities, doctors, sessions, leaves, appointments, enquiries, applications, feedback, staff, rate_limits';

/** Hashing is slow on purpose, so it is done once per file and not before every test. */
const adminHash = hashPassword(ADMIN.password);

export type Reply<T = any> = {
  status: number;
  body: { success: boolean; data: T; error: any; meta?: any };
  headers: Headers;
};
type Options = { body?: unknown; headers?: Record<string, string> };

export async function createHarness(source: Record<string, string> = {}) {
  const connection = await openTestDatabase();
  let current = new Date(START);
  const env = loadEnv({ JWT_SECRET, PROXY_SECRET, ...source }, () => {});
  const app = createApp({ db: connection.db, env, now: () => current });

  async function call<T = any>(method: string, path: string, options: Options = {}): Promise<Reply<T>> {
    const { body, headers = {} } = options;
    const response = await app.request(`/api/v1${path}`, {
      method,
      headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
      ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    });
    return { status: response.status, body: (await response.json()) as Reply<T>['body'], headers: response.headers };
  }

  /** Adds another account with the admin's password, reusing its hash because hashing is slow. */
  async function addStaff(role: 'admin' | 'desk' | 'doctor', email = `${role}@example.org`, doctorSlug?: string) {
    const [doctor] = doctorSlug
      ? await connection.db.select({ id: doctors.id }).from(doctors).where(eq(doctors.slug, doctorSlug))
      : [];
    const [row] = await connection.db
      .insert(staff)
      .values({ email, name: role, role, doctorId: doctor?.id ?? null, passwordHash: await adminHash })
      .returning({ id: staff.id });
    return { id: row!.id, email };
  }

  /** Signs in and returns a caller that sends the cookie and the CSRF header. */
  async function signIn(email: string = ADMIN.email, password: string = ADMIN.password) {
    const reply = await call('POST', '/staff/login', { body: { email, password } });
    if (reply.status !== 200) throw new Error(`Login failed: ${reply.status}`);
    const cookie = reply.headers.get('set-cookie')!.split(';')[0]!;
    return <T = any>(method: string, path: string, body?: unknown) =>
      call<T>(method, path, { body, headers: { cookie, 'x-requested-with': 'kk-staff' } });
  }

  async function reset() {
    current = new Date(START);
    await connection.db.execute(sql.raw(`TRUNCATE ${TABLES} CASCADE`));
    await seedDirectory(connection.db, directory);
    await connection.db.insert(staff).values({ email: ADMIN.email, name: ADMIN.name, role: 'admin', passwordHash: await adminHash });
  }

  return {
    app,
    db: connection.db,
    call,
    signIn,
    addStaff,
    reset,
    setNow: (iso: string) => void (current = new Date(iso)),
    close: () => connection.close(),
  };
}

export type Harness = Awaited<ReturnType<typeof createHarness>>;

export const booking = (overrides: Record<string, unknown> = {}) => ({
  requestId: randomUUID(),
  doctorSlug: 'asha',
  date: MONDAY,
  time: '10:00',
  patientName: 'Test Patient',
  phone: '9876543210',
  visitType: 'new',
  language: 'en',
  consent: true,
  kk_hp: '',
  ...overrides,
});
