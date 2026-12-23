# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

EventHub is an event ticket booking app built as a target for QA training. Every user works in a private sandbox: they see the shared static events plus their own, and nothing they do changes what another user sees.

| Part | Stack | Local port |
|---|---|---|
| `backend/` | Express, Prisma 5, MySQL 8, JWT, plain CommonJS JavaScript with JSDoc | 3001 (Swagger UI at `/api/docs`) |
| `frontend/` | Next.js 14 App Router, React 18, TypeScript, Tailwind, React Query v5 | 3000 |
| `tests/` | Playwright E2E specs in JavaScript, Chromium only | — |

The README predates auth and the sandbox (it describes `EVT-` booking refs, shared seat counts and 10 seeded events). Trust the code over it.

## Commands

The root, `backend/` and `frontend/` each have their own `package.json` and lockfile.

```bash
# One-time setup
npm install && npx playwright install chromium   # root: Playwright + concurrently
npm run setup                                    # backend + frontend deps
cp backend/.env.example backend/.env             # set DATABASE_URL and JWT_SECRET
cp frontend/.env.local.example frontend/.env.local
npm run db:push                                  # apply schema (non-interactive); `npm run migrate` makes migration files
npm run seed                                     # see warning below

# Daily
npm run dev                                      # backend (nodemon) + frontend (next dev)
npm run build                                    # frontend production build

# Tests
npm test                                                 # all specs
npx playwright test tests/<file>.spec.js --reporter=line # one file
npx playwright test -g "<test title>"                    # one test
npm run test:ui                                          # UI mode
npm run test:report                                      # last HTML report
docker compose up --build                                # run specs in the Playwright image
```

- `npm run seed` upserts the two test users and three static events, and **deletes every user-created event and its bookings**.
- `npm run lint` is not usable: no ESLint config is committed, so `next lint` stops at an interactive setup prompt.
- If the backend complains the Prisma client is missing after an install, run `cd backend && npx prisma generate`.

There are no unit tests. To reproduce the PR checks locally (CI uses Node 21.7.1):

```bash
(cd backend && node --check server.js && node --check app.js)
(cd backend && npx prisma validate && npx prisma format)   # CI fails if format rewrites schema.prisma; any placeholder DATABASE_URL works
(cd frontend && npx tsc --noEmit && npm run build)
```

## Playwright specs run against the deployed site

`playwright.config.ts` points `baseURL` at `https://eventhub.rahulshettyacademy.com`, so specs need no local servers and **do not test local changes**. To run them against localhost:

- `booking-flow.spec.js` uses relative URLs: set `baseURL` to `http://localhost:3000`, and set `EVENTHUB_API_URL=http://localhost:3001/api` for its API setup and cleanup. Without it, it calls the deployed API at `https://api.eventhub.rahulshettyacademy.com/api`, a different host from the site.
- `booking-management.spec.js` hardcodes its own `BASE_URL` constant; edit that too.

All specs log in as the same account and clear its bookings, so keep `workers: 1` and `fullyParallel: false`. The deployed static events differ from `seed.js`, so specs should create the events they need rather than rely on seeded ones.

## Backend

Requests flow `routes/` → `controllers/` → `services/` → `repositories/` (Prisma). `server.js` connects Prisma and listens; `app.js` wires middleware, the routers, `/api/health`, and `/api/config` (public feature flags such as `SHOW_EXPLORE_LINKS`). Business rules live in services, which throw error classes from `src/utils/errors.js`; `middleware/errorHandler.js` turns those into HTTP responses. Every event and booking route requires `Authorization: Bearer <jwt>`. Routes carry `@swagger` JSDoc comments, which feed the Swagger UI.

### The per-user sandbox

This spans repositories and services and is the main thing to understand before changing either.

- **Visibility:** event queries filter on `OR: [{ isStatic: true }, { userId }]`. Static events are shared and cannot be edited or deleted; every other event belongs to one user.
- **Seat counts are computed, not stored.** A normal booking does not touch `Event.availableSeats`. `eventService.withPersonalSeats` and `bookingService.createBooking` subtract only the current user's booked quantity from it, so one user's bookings never affect another's counts, and cancelling (which deletes the booking row) restores seats automatically.
- **The one exception:** when a user is at the booking cap and the only booking left to prune is for the same event they are booking, `eventRepository.decrementSeats` permanently lowers `availableSeats` so the count still visibly drops.
- `updateEvent` changes `totalSeats` but never adjusts `availableSeats`.

### Business rules

- A user keeps at most 6 events of their own (`MAX_USER_DYNAMIC_EVENTS`). Creating a seventh deletes their oldest, and its bookings cascade.
- A user keeps at most 9 bookings (`MAX_USER_BOOKINGS`). Booking a tenth deletes their oldest, preferring one for a different event.
- 1 to 10 tickets per booking (`validators/bookingValidator.js`).
- Booking refs look like `C-7K2Q9X`: the uppercase first letter of the event title, a dash, six characters.
- Viewing another user's booking returns 403 (the UI shows "Access Denied"); cancelling one returns 404.
- `PUT /api/events/:id` reuses the create validator, so it needs every required field, not just the changed ones.
- Refund eligibility (one ticket is eligible, more are not) exists only in the frontend, in `app/bookings/[id]/page.tsx`.

Seeded users, both with password `Magiclife1!`: `rahulshetty1@gmail.com` (the test account) and `rahulshetty1@yahoo.com` (useful as the "other user" in access tests).

## Frontend

- Pages live in `app/`. `app/admin/events` and `app/admin/bookings` are management screens for the logged-in user's own data; there are no roles.
- Event and booking data goes through React Query hooks in `lib/hooks/useEvents.ts` and `useBookings.ts`, which call `lib/api/eventsApi.js` and `bookingsApi.js`. Mutations that change seat counts invalidate both the `events` and `bookings` queries.
- `lib/api/client.js` is the axios instance. It attaches the JWT from `localStorage['eventhub_token']`, unwraps responses to the API body (`{ success, data, pagination? }`), and on a 401 clears the token and redirects to `/login`.
- Auth state is a React context in `lib/hooks/useAuth.tsx`; `components/auth/AuthGuard.tsx` wraps every page from the root `app/layout.tsx`, so route protection is decided there, not per page.

### Duplicate API clients

`lib/api/` holds older TypeScript clients (`client.ts`, `events.ts`, `bookings.ts`, `index.ts`) beside the JavaScript ones.

- Edit the `.js` clients by default. The one live use of a `.ts` client is `app/bookings/page.tsx`, which calls `bookings.ts` for "Clear all bookings".
- Next resolves `.js` before `.ts`, so an import of `@/lib/api/client` runs `client.js` while TypeScript type-checks against `client.ts`. Keep their exports compatible.
- `bookings.ts` `cancel()` calls `PATCH /bookings/:id/cancel`, which the backend does not have. Use `cancelBooking` from `bookingsApi.js`.

## CI and deployment

- `ci.yml` runs on PRs to `main`: the backend and frontend checks above, plus a schema-drift job that SSHes to production and compares its database to the PR's `schema.prisma`.
- `deploy.yml` runs on push to `main`. It runs `ci.yml` as a gate, then SSHes to the server, writes `.env` files from secrets, builds, and reloads PM2. **It does not run Prisma migrations.** For a schema change, run `npx prisma migrate deploy` on the server before merging, or the drift check fails.
- `playwright.yml` runs the specs on push to `main`; failing tests fail the job, and the HTML report is uploaded as an artifact either way.

## Writing tests

- One file per feature: `tests/<feature-name>.spec.js`.
- Locator priority: `data-testid`, then role, then label or placeholder, then id, then CSS class.
- Never use `page.waitForTimeout()`; rely on web-first assertions.
- Each test is self-contained (log in, act, assert) with step comments.
- The `playwright-best-practices` skill has the full standards; the `eventhub-domain` skill has the API, selectors and user flows.
- Skills in `.claude/skills/` form a pipeline: `/create-scenarios <area>` writes `docs/test-scenarios.md`, `/test-strategy` assigns scenarios to test-pyramid layers in `docs/test-strategy.md`, `/generate-tests <feature>` writes specs, and `/review-tests <file>` reviews them.
