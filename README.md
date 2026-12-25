# Kazi Hospital API

Hono + Drizzle on Postgres: public booking and forms, and the staff desk (appointments, doctors,
messages, posters, accounts). The contract is in [docs/API.md](docs/API.md); how the pieces fit is
in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). The website is in
[kk_frontend](https://github.com/mdfakih/kk_frontend).

## Local development

Node 24.

    npm install
    cp .env.example .env    # optional; set STAFF_* to get a staff login
    npm run dev             # http://localhost:4000/api/v1

With no `DATABASE_URL`, data lives in `.data/pg` (PGlite). `dev` migrates and seeds it itself.
Only one process can open that folder, so stop `dev` before running `db:migrate` or `db:seed`.

## Commands

| Command | Does |
|---|---|
| `npm test` / `npm run test:coverage` | Tests on in-memory PGlite (or `TEST_DATABASE_URL`) |
| `npm run typecheck` / `npm run build` | TypeScript check, nothing is emitted |
| `npm start` | Run the server |
| `npm run db:generate` | New migration after editing `src/db/schema.ts` |
| `npm run db:migrate` / `npm run db:seed` | Prepare the database named by `DATABASE_URL` |
| `npm run staff:password` | Give the account `STAFF_EMAIL` the password `STAFF_PASSWORD`; ends its open sessions |

## Deploying (Render + any Postgres)

Step by step in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). Any host that runs `npm ci` and `npm start` works.
Run `npm run db:migrate` after an update that adds a file to `drizzle/`, before the new code serves requests.
`src/index.ts` and `vercel.json` are for running it on Vercel instead.

Outside Vercel, the client address comes from `x-client-ip` sent with the secret, else the socket.

## Staff accounts

The first account comes from `STAFF_*` during seeding and is an `admin`. Further `admin`, `desk` and
`doctor` accounts are made through `/staff/accounts`. Who may do what is decided in one file,
`src/modules/staff/permissions.ts`; a doctor's queries are limited to their own rows.

## Layout

`src/modules/<feature>` routes, logic and queries · `src/lib` pure helpers ·
`src/middleware` gateway, rate limit, staff session · `src/db` schema, migrations runner, seed.

Logged: errors (code, method, route, request id), staff changes (staff id, path, status) and failed
sign-ins. Never log request data: it contains patient details.
