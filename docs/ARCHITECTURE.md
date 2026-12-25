# Architecture

Two independent apps in two repositories. Each has its own lockfile, tests and environment file, so
either can be deployed or replaced without touching the other.

| Repository | Holds |
|---|---|
| [kk_frontend](https://github.com/mdfakih/kk_frontend) | Next.js site: public pages, booking, staff desk screens, QR posters |
| [kk_backend](https://github.com/mdfakih/kk_backend) | Hono API: doctors, slots, bookings, messages, staff accounts, Postgres. Also this documentation |

For local work, clone them next to each other. The browser tests of the frontend look for the API in
`../backend` or `../kk_backend`.

## How a request travels

```
Browser ──► frontend (Next.js) ──► /api/* route handler ──► backend (Hono) ──► Postgres
              static pages            adds shared secret        validation,
              served from CDN         and client IP             rules, storage
```

- The browser only ever talks to the frontend's origin. The staff cookie is therefore first-party
  and the backend address is never exposed.
- `/api/*` forwards to the backend with `x-proxy-secret` and `x-client-ip`. The backend trusts the
  client IP only when the secret matches; otherwise it uses its own connection information.
- Public pages are prerendered. Doctor data is cached and refreshed from the API. If the API is
  asleep or down, pages keep their last good content and the booking screen tells the visitor to phone.

## Who owns what

| Concern | Owner |
|---|---|
| Doctors, OPD hours, leave, slots, bookings, messages, staff accounts | backend |
| Who may do what | backend `src/modules/staff/permissions.ts`; the frontend only hides what a role cannot use |
| Page copy, speciality descriptions, symptom guide, translations | frontend `src/content` |
| Look, motion, accessibility | frontend `src/components`, `src/app/globals.css` |
| First-run data | backend `data/directory.json` (copied to the frontend as its snapshot) |

## Appointments

```
patient online ─┐                     ┌─► confirmed ─► seen / missed
QR poster ──────┼─► booked ─(desk)────┘        ▲
                │      └────────► cancelled ◄──┤
phone, desk ────┴──────────────────────────────┘ booked by staff, confirmed at once
```

- A patient changes or cancels with the reference and the phone number. The desk can move, correct and
  cancel everything. A doctor sees only their own patients and marks them as seen or missed.
- When hours or leave change, existing bookings stay and are listed as "needs a call".
- A QR poster is a link such as `/book?doctor=…&lang=ur&at=main-gate`. `at` is stored with the booking,
  so the desk sees which posters are used.

## Database

Local development and tests use PGlite (Postgres compiled to WebAssembly, stored in `.data`), so
nothing has to be installed. Production uses any Postgres through `DATABASE_URL`. The same migrations
run on both.

Double booking is prevented by the database, not by application checks: a partial unique index on
`(doctor_id, date, time)` for appointments that are not cancelled.

All dates and times are hospital-local (Asia/Kolkata), stored as `date` and `HH:MM`.
