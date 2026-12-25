# API contract (v1)

Base path `/api/v1`. JSON only. Every response uses one envelope:

```jsonc
{ "success": true,  "data": …,  "error": null, "meta": {…}? }
{ "success": false, "data": null, "error": { "code": "SLOT_TAKEN", "message": "…human text…", "fields": { "phone": "…" }? } }
```

Error codes: `VALIDATION` 400 · `UNAUTHENTICATED` 401 · `FORBIDDEN` 403 · `NOT_FOUND` 404 · `SLOT_TAKEN` 409 ·
`SLOT_UNAVAILABLE` 409 · `NOT_CHANGEABLE` 409 · `STALE` 409 · `EMAIL_TAKEN` 409 · `TOO_MANY_BOOKINGS` 429 · `RATE_LIMITED` 429 · `INTERNAL` 500.

`fields` values are codes, translated by the frontend: `required | invalid | too_long | out_of_range`.

In production every call except `GET /health` must carry a valid `x-proxy-secret`, otherwise `FORBIDDEN`:
the backend has its own public address and must not be usable directly.

Weekdays are ISO: 1 = Monday … 7 = Sunday. Dates `YYYY-MM-DD`, times `HH:MM` (24 h), Asia/Kolkata.

## Types

```ts
type Session = { weekday: 1|2|3|4|5|6|7; start: string; end: string }
type Doctor = {
  slug: string; name: string; qualifications: string[]; title: string; role: string | null
  specialities: string[]; focus: string[]; background: string[]; photo: string | null
  bookingMode: 'online' | 'call'; sessions: Session[]
}
type DayAvailability = {
  date: string; weekday: number
  status: 'open' | 'full' | 'closed' | 'leave'   // closed = no session that day (or all slots already past)
  slots: { time: string; available: boolean }[]  // [] when closed or leave; past / too-soon slots are omitted
}
type AppointmentStatus = 'booked' | 'confirmed' | 'completed' | 'cancelled' | 'no_show'
type Appointment = {           // public view, returned after booking and on lookup
  reference: string            // "KK-7F3Q9M": 6 chars, alphabet without 0 O 1 I L
  status: AppointmentStatus; date: string; time: string
  patientName: string; visitType: 'new' | 'follow_up'
  doctor: { slug: string; name: string; title: string }
  canChange: boolean           // status booked|confirmed and start time still in the future
  needsCall: boolean           // see "Stranded bookings"
}
type StaffAppointment = Appointment & {
  id: string; phone: string; email: string | null; age: number | null; gender: string | null
  reason: string | null; language: string; createdAt: string   // ISO timestamp
  source: 'web' | 'qr' | 'phone' | 'walk_in'   // how the booking was made
  place: string | null       // which poster was scanned, only with source 'qr'
  note: string | null        // for staff only, never in a public answer
  arranged: boolean          // staff chose a time outside the doctor's published hours
}
type StaffUser = { id: string; name: string; email: string; role: 'admin' | 'desk' | 'doctor'; doctor: { slug: string; name: string } | null }
type Account = StaffUser & { active: boolean; createdAt: string }
type Leave = { id: string; from: string; to: string; start: string | null; end: string | null; note: string | null }
// Inbox row = the POST body of that form minus consent and kk_hp, plus { id, status, createdAt }
```

## Public

| Method and path | Body / query | Returns |
|---|---|---|
| GET `/health` | | `{ status: 'ok' }` never touches the database, so uptime pings do not keep it awake |
| GET `/health/db` | | `{ status: 'ok' }` after a real query; 500 `INTERNAL` if it fails |
| GET `/directory` | | `{ specialities: {slug,name}[], doctors: Doctor[] }` active doctors, seed order |
| GET `/doctors/:slug/availability` | `from?` (default today), `days?` 1–31 (default 14) | `DayAvailability[]` |
| GET `/availability/next` | `speciality?` | `{ doctorSlug, date, time }[]` earliest free slot per online doctor within the booking window, soonest first |
| POST `/appointments` | `{ requestId, doctorSlug, date, time, patientName, phone, email?, age?, gender?, reason?, visitType, language, source?: 'web' \| 'qr', place?, consent: true, kk_hp }` | 201 `Appointment` |
| POST `/appointments/lookup` | `{ reference, phone }` | `Appointment` (404 if the pair does not match; same message for either wrong) |
| POST `/appointments/cancel` | `{ reference, phone }` | `Appointment` |
| POST `/appointments/reschedule` | `{ reference, phone, date, time }` | `Appointment`, same reference, status back to `booked` |
| POST `/enquiries` | `{ name, phone, email?, topic, message, consent: true, kk_hp }` | 201 `{ received: true }` |
| POST `/applications` | `{ name, phone, email, department, qualification, experienceYears, message?, consent: true, kk_hp }` | 201 `{ received: true }` |
| POST `/feedback` | `{ name, rating 1–5, message, department?, mayPublish: boolean, kk_hp }` | 201 `{ received: true }` |
| GET `/feedback` | | `{ name, rating, message, department, date }[]` only rows staff approved **and** `mayPublish`, newest first, max 12 |

Rules

- Slots are 15 minutes, one patient per slot. Bookable from 30 minutes ahead to 30 days ahead.
- A doctor with `bookingMode: 'call'` has no slots; booking returns `SLOT_UNAVAILABLE`.
- `phone`: Indian mobile. Accept `+91`, `91`, leading `0`, spaces and dashes; and Devanagari or Arabic/Urdu digits; store as 10 ASCII digits starting 6–9.
- `gender`: `female | male | other | undisclosed`. `language`: `en | hi | mr | ur`. `topic`: `general | health-check | insurance | callback | records`.
- Names may not contain line breaks, `:`, `<`, `>`, `@` or `//`: the desk sends them on in messages, where they must never turn into a link.
- Max lengths: name 80, email 120, reason 500, message 1500, other short text 120. Trim everything. `age` 0–120, `experienceYears` 0–60.
- `kk_hp` is an optional honeypot: if present and non-empty, answer `VALIDATION` and store nothing. Never a fake success: browser autofill could give a real patient an appointment that does not exist.
- `requestId` is a client-generated UUID, stored unique. A repeat of the same `requestId` (retry after a timeout) returns the original appointment with 200, checked before the slot and phone-cap rules and again after any unique violation. If the repeat names another phone or doctor it is not a retry: `STALE`.
- `source` defaults to `web`. `place` is 1–40 characters of `a-z 0-9 -`, stored only with `qr`. A bad `source` or `place` is ignored, never a reason to refuse a patient.
- At most 3 upcoming active appointments per phone number → `TOO_MANY_BOOKINGS`.
- The phone cap is checked and the row inserted in one transaction holding an advisory lock on the phone number.
- Every status or time change names the statuses it is allowed from in its `WHERE`. Zero rows updated means `NOT_CHANGEABLE`, so a late reschedule can never revive a cancelled booking.
- Rate limits (fixed window, stored in Postgres so they hold across serverless instances), per client IP. Many patients share one IP (hospital Wi-Fi, mobile carriers), so limits are generous and set by environment:
  bookings 60 / hour and 150 / day · lookup, cancel, reschedule 40 / 15 min together · forms 30 / hour · staff login 10 / 15 min per IP and 500 / 15 min per email. IPv6 is counted per /64 network.

### Stranded bookings

`needsCall` is computed on read: true when an active (`booked`, `confirmed`) future appointment no longer fits the doctor's sessions, leave, `active` or `bookingMode`. Staff can then change hours or leave freely, and nobody already booked is forgotten. For an `arranged` appointment the published hours and `bookingMode` do not count; leave and a hidden doctor still do. A time that staff booked or moved while the doctor was already `call` is not stranded by `bookingMode` alone (hours, leave and `active` still count), so the desk's own bookings for a call-only doctor are not flagged the moment they are made. When the patient moves an arranged appointment online, `arranged` becomes false.

## Staff (cookie session)

Who may do what. Anything else is `FORBIDDEN`.

| | admin | desk | doctor |
|---|---|---|---|
| See appointments and summary | all | all | own only |
| Mark confirmed, seen, missed | all | all | own only |
| Cancel, create, move, correct details | yes | yes | no |
| Leave | all | all | own only |
| Doctor settings and weekly hours | yes | yes | no (may read own) |
| Messages, posters | yes | yes | no |
| Accounts | yes | no | no |

A doctor asking for somebody else's appointment, leave or profile gets `NOT_FOUND`, as if it did not exist.

| Method and path | Body / query | Returns |
|---|---|---|
| POST `/staff/login` | `{ email, password }` | `StaffUser` + cookie. A switched-off account is answered like a wrong password |
| POST `/staff/logout` | | `{ ok: true }` |
| GET `/staff/me` | | `StaffUser` |
| POST `/staff/password` | `{ current, next }`, next 10–200 characters | `{ ok: true }` + new cookie; every other session of this account ends. Wrong `current`: `VALIDATION` with `fields.current = 'invalid'`. At most 10 tries in 15 minutes per account |
| GET `/staff/summary` | | `{ today: { total, booked, confirmed, completed, cancelled, no_show }, next7Days: { date, count }[7], byDoctorToday: { slug, name, count }[], newMessages: { enquiries, applications, feedback }, needsCall: number }`. For a doctor: own numbers, `newMessages` all 0 |
| GET `/staff/appointments` | `from?`, `to?`, `status?`, `doctor?`, `q?` (name, phone, reference), `needsCall=true?`, `page` 1, `limit` 25 max 100 | `StaffAppointment[]`; `meta { total, page, limit }`; date then time ascending |
| POST `/staff/appointments` | `{ requestId, doctorSlug, date, time, patientName, phone, email?, age?, gender?, reason?, note?, visitType, language?, source: 'phone' \| 'walk_in', outsideHours?: boolean }` | 201 `StaffAppointment`, status `confirmed`. Same `requestId` rules as the public booking |
| PATCH `/staff/appointments/:id` | `{ status, was?, date, time }` | updated row. `was`, `date` and `time` are what the staff screen was showing; if one has changed since, `STALE`. `cancelled` rows cannot be changed and only `booked` or `confirmed` ones can be cancelled (`NOT_CHANGEABLE`) |
| POST `/staff/appointments/:id/move` | `{ date, time, from: { date, time }, outsideHours?: boolean }` | updated row, status `confirmed`. `from` is what the screen was showing, else `STALE`. Only `booked` and `confirmed` rows, also when their time has passed (a patient who comes late) |
| PATCH `/staff/appointments/:id/details` | at least one of `{ patientName, phone, email, age, gender, reason, note }`; `null` empties the optional ones | updated row. Not for `cancelled` |
| GET `/staff/doctors` | | `(Doctor & { id, active })[]` including inactive; a doctor sees only the own entry |
| GET `/staff/doctors/:slug/availability` | `from?`, `days?` as in the public one | `DayAvailability[]` for the desk: no 30-minute lead, up to 90 days ahead, also for `bookingMode: 'call'` when the doctor has sessions |
| PATCH `/staff/doctors/:slug` | `{ active?, bookingMode? }` | updated doctor |
| PUT `/staff/doctors/:slug/sessions` | `{ sessions: Session[] }` replaces all; end after start, times on :00 :15 :30 :45, no overlaps on a day, max 21 | updated doctor |
| GET `/staff/doctors/:slug/leave` | | `Leave[]` today onwards |
| POST `/staff/doctors/:slug/leave` | `{ from, to, start?, end?, note? }` | 201 `Leave & { affectedAppointments: number }`. `start`+`end` (both or neither) block only part of each day. Existing bookings are kept and become `needsCall` |
| DELETE `/staff/leave/:id` | | `{ ok: true }` |
| GET `/staff/inbox` | `type=enquiry\|application\|feedback`, `status?`, `page`, `limit` | rows newest first + meta |
| PATCH `/staff/inbox/:type/:id` | `{ status }` | enquiry and application: `new \| in_progress \| closed`; feedback: `new \| approved \| hidden` |
| GET `/staff/posters` | | `{ place, bookings, lastBookedAt }[]` for `source` `qr`, created in the last 90 days, most bookings first; `place` null for codes without a place |
| GET `/staff/accounts` | | `Account[]` by name |
| POST `/staff/accounts` | `{ name, email, role, doctorSlug?, password }`; `doctorSlug` needed for `doctor`, refused for others | 201 `Account`; `EMAIL_TAKEN` |
| PATCH `/staff/accounts/:id` | at least one of `{ name, active, password }` | `Account`. Own account: `active: false` is `FORBIDDEN`, so an administrator cannot lock everybody out, and so is `password`: `/staff/password` asks for the present one. A new password or `active: false` ends that person's sessions |

Desk bookings and moves

- Time on :00 :15 :30 :45, slot end still in the future, at most 90 days ahead.
- The time must be free in the desk availability above. With `outsideHours: true` any other time is allowed too and the row is stored with `arranged: true`; a time that fits the published hours is stored with `arranged: false` even if the flag was sent.
- Never on leave and never for a hidden doctor, with or without the flag: `SLOT_UNAVAILABLE`. One patient per slot always: `SLOT_TAKEN`.
- The three-per-phone rule does not apply: families share a phone.
- Cookie `kk_staff`: HS256 JWT, `HttpOnly; SameSite=Strict; Path=/; Secure` in production, 8 h.
- State-changing staff calls also require header `x-requested-with: kk-staff` (CSRF defence in depth).
- Passwords: scrypt with per-user salt, constant-time compare; unknown email takes the same time as wrong password.
- The first account is an `admin` from `STAFF_EMAIL`, `STAFF_PASSWORD`, `STAFF_NAME` during `npm run db:seed`. Never a default password in code.
