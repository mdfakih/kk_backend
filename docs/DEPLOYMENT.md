# Putting the preview online

A free Neon database, a free Render service for the API and a free Vercel project for the website.
Limits below were read from the providers' documentation on 26 December 2026.

## Before you start

- Accounts at Neon, Render and Vercel. Render and Vercel need access to
  [kk_backend](https://github.com/mdfakih/kk_backend) and [kk_frontend](https://github.com/mdfakih/kk_frontend).
- Three secrets. Make each one with this command and keep them in a password manager:

  ```
  node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
  ```

  You need `JWT_SECRET`, `PROXY_SECRET` and `PREVIEW_PASSCODE`. A passcode people can
  type is fine if it is random, for example four unrelated words.

## 1. Database (Neon)

Create a project in **AWS Asia Pacific (Singapore)**. The region cannot be changed later, and Neon has
none in India. Copy both connection strings: the **pooled** one is for the API, the **direct** one for
the commands in step 2.

## 2. Fill the database (from your computer)

In the `kk_backend` folder, set all the values in the same window. Otherwise the staff account from your
local `.env` would be created online. PowerShell:

```
$env:DATABASE_URL = "<direct string from Neon>"
$env:STAFF_EMAIL = "<email of the administrator>"
$env:STAFF_PASSWORD = "<new password, 10 or more characters>"
$env:STAFF_NAME = "<name of the administrator>"
npm run db:migrate
npm run db:seed
```

Close the window afterwards. This account is the administrator: it creates the accounts of the front desk
and the doctors under Accounts in the staff desk. Run `db:migrate` again before each update that adds a
file to `drizzle`. If the administrator's password is lost, set the same variables and run
`npm run staff:password`; everybody signed in with the old one is signed out.

## 3. API (Render)

New, Web Service, choose `kk_backend`.

| Setting | Value |
|---|---|
| Region | Singapore, next to the database |
| Branch | `main` |
| Build command | `npm ci` |
| Start command | `npm start` |
| Instance type | Free |
| Health check path | `/api/v1/health` |

Environment variables:

| Name | Value |
|---|---|
| `NODE_ENV` | `production` |
| `DATABASE_URL` | pooled string from Neon |
| `JWT_SECRET` | your secret |
| `PROXY_SECRET` | your secret |

Render puts every push to `main` online. Run `npm run db:migrate` first if the push adds a file to `drizzle`.

`https://<service>.onrender.com/api/v1/health` must answer `"status":"ok"`. Every other address must
answer `FORBIDDEN`: only the website may use the API.

## 4. Website (Vercel)

1. Add New, Project, choose `kk_frontend`.
2. Environment variables:

   | Name | Value |
   |---|---|
   | `BACKEND_URL` | `https://<service>.onrender.com`, no slash at the end |
   | `PROXY_SECRET` | same as in the API |
   | `NEXT_PUBLIC_SITE_URL` | `https://<site-project>.vercel.app` |
   | `NEXT_PUBLIC_PREVIEW` | `true`, keeps search engines out |
   | `PREVIEW_PASSCODE` | your passcode |

3. Deploy. After changing a variable, redeploy: it does not apply to a running version.
4. Firewall, Configure, New Rule: path starts with `/api/`, action Rate Limit, 100 requests in 60
   seconds per IP. The free plan includes one such rule per project.

The website is set to run in Singapore (`vercel.json`), next to the API.

On another host than Vercel, put a proxy in front that overwrites `x-real-ip` and `x-forwarded-for`:
the limits per visitor rely on them.

## 5. Try it

Open the site in a private window: it asks for the passcode. Book an appointment, find it in `/staff`,
confirm it, then cancel it under "Change or cancel a booking". Print QR posters only when the address is
final: a printed code always leads to the address it was made for. Send the link and the passcode to the
director separately.

## What the free plans mean

| | Limit | Effect |
|---|---|---|
| Neon | sleeps after 5 minutes without use, cannot be turned off | The first live answer after a pause is slower. Pages open at full speed because they do not wait for the database. Open the site two minutes before a demonstration |
| Neon | 100 compute hours a month, 1 GB | Plenty for a preview. At the limit the database stops until next month; pages keep working and booking asks people to phone |
| Neon | restore up to 6 hours back | Not a backup |
| Render | sleeps after 15 minutes without visitors, about a minute to start | The first live answer after a pause can take a minute; the website waits for it. Pages open at full speed |
| Render | 750 hours a month for all free services of the account together | One service can run all month. A second free one can use up the hours, then all stop until next month |
| Render | restarts at any time, keeps no files | No effect: everything is stored in the database |
| Vercel | 1 million function calls, 4 CPU hours, 100 GB a month | Plenty for a preview. Above it the project can be paused |

Do not point an uptime monitor at `/api/v1/health/db`: it would keep the database awake and use up the
hours. `/api/v1/health` is safe.

## Going live for patients

Before the first real patient books:

1. The hospital has signed off all content and the translations.
2. Paid plans for all three services, with database backups. Check Vercel's terms: a hospital's public site may not be
   allowed on the free plan.
3. Bookings confirmed by a code sent to the patient's phone (needs a paid SMS or WhatsApp service).
4. A rule for how long patient data is kept, and a check of the privacy text against India's data
   protection law.
5. Access to hosting logs only for people who may see patient data.
6. A fresh database without the trial data.
7. `NEXT_PUBLIC_PREVIEW=false`, no `PREVIEW_PASSCODE`, `NEXT_PUBLIC_SITE_URL` set to the real domain,
   redeploy, then move the domain. Links to the old pages are redirected.
