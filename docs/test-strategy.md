# EventHub — Booking Management Test Strategy

Generated: 2026-12-23
Input: `docs/test-scenarios.md` (82 scenarios, TC-001 to TC-511, generated 2026-12-23).
Consumer: `/generate-tests` builds the E2E journeys in §3.4 and the API suite in §3.2. §2 explains why the Unit and Component layers need setup before anything can run there.

---

## 1. Distribution

Each scenario has one **primary layer**: the lowest layer that tests it adequately. Critical rules also get **secondary** coverage at other layers for defense in depth (§4).

| Layer | TCs | Runner | Focus | Approx. run time |
|---|---|---|---|---|
| Unit | 10 | `node:test` (built into Node, no new dependency); not set up yet | Booking ref generation, price, limit-cleanup selection, the order of prune and checks, pagination defaults | < 2 s total |
| API | 29 | Playwright `request` fixture, against `EVENTHUB_API_URL` | HTTP contracts, status codes, sandbox isolation, rules that need the real database | ~60–90 s (the limit tests create 9–10 bookings each) |
| Component | 24 | Target: Vitest + React Testing Library (not installed). Interim: Playwright with every API call mocked via `page.route` | UI states, dialogs, error handling, client-only refund logic | Vitest < 5 s; interim ~3 s per test |
| E2E | 19 TCs in 9 journeys (12 tests) | Playwright browser against `baseURL` | Critical multi-page journeys, cross-user access in the UI, cross-page cache behaviour | ~2–3 min |
| **Total** | **82** | | | |

**Shape:** the API layer is the widest, not the unit layer. That is deliberate. Most booking rules (per-user seat counts, the 9-booking limit, cascades, isolation) are Prisma queries, so a unit test with mocked repositories would mostly test the mocks. The unit layer covers the logic that is real computation or ordering; everything that depends on query results goes to API, which is still fast and runs without a browser. E2E is the narrowest layer: 12 tests.

---

## 2. Tooling gaps (read before generating tests)

| Gap | Effect | Recommendation |
|---|---|---|
| **No unit runner.** Neither `backend/` nor `frontend/` has Jest, Vitest or Mocha. | The 10 unit TCs cannot be written yet. | Use Node's built-in `node:test` (`node --test backend/test/`), which needs no install. |
| **`randomRef` and `generateUniqueRef` are not exported** from `bookingService.js` (lines 11 and 21). | TC-100, 101, 102 and 416 cannot call them directly. | Export them (for example `module.exports._internal = { randomRef, generateUniqueRef }`), or test through `createBooking` with mocked repositories. Mocking the `prisma.booking.create` call at `bookingService.js:103` is awkward, so exporting is simpler. |
| **No component runner.** No Vitest, Testing Library or jsdom. | The 24 component TCs cannot run in isolation. | Long term: Vitest + `@testing-library/react` in `frontend/`. **Until then, write them as Playwright tests with all API calls mocked through `page.route`** ("interim" in §3.3). These are slower than real component tests but need no backend and no test data. |
| **`RefundEligibility` is not exported**; it is a function inside `app/bookings/[id]/page.tsx:21`. | Vitest cannot render it on its own. | Move it to `components/bookings/RefundEligibility.tsx`. The interim Playwright approach works without this. |
| **`/generate-tests` writes only Playwright E2E tests.** | It covers §3.4, and §3.2 through the `request` fixture. | Unit (§3.1) and Vitest component tests (§3.3) need writing by hand or a new skill. |
| **Expired-token and wrong-secret tokens need `JWT_SECRET`.** | Part of TC-205 cannot run against the deployed API. | Run those cases only on localhost, using `test.skip` when `EVENTHUB_API_URL` is not local. |

**Test data rules for every layer that touches the API:** create events through `POST /api/events` and delete them afterwards (deletion cascades to their bookings). Never rely on seeded or static events: the deployed static events differ from `seed.js` (anti-pattern A2). Clear bookings through `DELETE /api/bookings`, not the UI (A3). Never run the seat-burning tests (TC-109, TC-403) against a static event, because `decrementSeats` changes a shared row and would affect every user (scenario observation O6). User A is `rahulshetty1@gmail.com`; User B is `rahulshetty1@yahoo.com` (password `Magiclife1!` for both). Confirm User B exists on the deployed site before relying on it. Keep `workers: 1`, because every spec shares User A.

---

## 3. Layer assignments

### 3.1 Unit (10): `backend/test/bookingService.test.js`

Mock the repositories with `mock.method(bookingRepository, …)` and `mock.method(eventRepository, …)`. The service requires the same exported objects, so the mocks take effect.

| TC | Title | Function under test | Source | What the test proves |
|---|---|---|---|---|
| TC-100 | Ref starts with the title's first letter | `randomRef('Tech Summit')` | `bookingService.js:11` | Matches `^T-[A-Z0-9]{6}$` |
| TC-101 | Lowercase title gives an uppercase prefix | `randomRef('jazz night')` | `bookingService.js:12` | Prefix is `J` |
| TC-416 | Non-letter first character | `randomRef('2027 Expo')`, `randomRef('#Launch')`, `randomRef(undefined)` | `bookingService.js:12` | Prefixes `2`, `#`, and the fallback `E` |
| TC-102 | Collision retry | `generateUniqueRef` with `findByRef` returning a booking for the first 2 calls | `bookingService.js:21` | Returns the 3rd ref; after 10 collisions falls back to `<prefix>-<base36 timestamp>` |
| TC-103 | Total = price × quantity | `createBooking` with `findById` returning `price: '250.00'` | `bookingService.js:99` | `totalPrice` passed to create is 1000 |
| TC-107 | 10th booking triggers pruning | `createBooking` with `countUserBookings` = 9 vs 8 | `bookingService.js:70-80` | `delete` is called once at 9 and not at 8 |
| TC-402 | Exactly at the boundary | Same, with counts 8, 9 and 10 | `bookingService.js:72` | `count >= MAX_USER_BOOKINGS` |
| TC-108 | Prefer a booking for a different event | `findOldestUserBookingExcludingEvent` returns B1; `findOldestUserBooking` returns B0 | `bookingService.js:73-74` | B1 is deleted, `findOldestUserBooking` is never called, `decrementSeats` is not called |
| TC-312 | A failed booking still prunes | count = 9; `eventRepository.findById` returns `null` (or seats are too few) | `bookingService.js:70-90` | `delete` runs **before** the `NotFoundError` or `InsufficientSeatsError`. This pins down defect O5 |
| TC-406 | Pagination defaults | `getBookings({ page: '0', limit: 'abc' })` with a stub `findAll` | `bookingService.js:37-50` | `page` 1, `limit` 10, `totalPages = ceil(total / limit)` |

Secondary unit checks, folded into the files above:
- TC-109: `decrementSeats` is called only when the pruned booking is for the same event.
- TC-114: `cancelBooking` calls `delete` and never updates a status.
- TC-202: `cancelBooking` throws `NotFoundError` when `findById(id, userId)` returns `null`.
- TC-210: `errorHandler` with `NODE_ENV=production` returns `"Internal server error"` for an unknown error.

### 3.2 API (29): `tests/booking-api.spec.js`

Use the Playwright `request` fixture against `process.env.EVENTHUB_API_URL ?? 'https://api.eventhub.rahulshettyacademy.com/api'`. Get a token with `POST /auth/login`; no browser needed. Assert the **exact messages from the code**, not the ones in `api-reference.md`, which are out of date (for example, insufficient seats returns `Only N seat(s) available, but M requested`).

#### Contracts and reads

| TC | Title | Endpoint | Service function | Assertion |
|---|---|---|---|---|
| TC-002 | Newest first | `GET /bookings` | `bookingRepository.findAll` (`orderBy createdAt desc`) | Order B3, B2, B1 |
| TC-011 | Fetch by reference | `GET /bookings/ref/:ref` | `getBookingByRef` | 200, `data.bookingRef`, `data.event` present |
| TC-014 | Response shape and pages | `GET /bookings?page&limit` | `getBookings` | `pagination` fields; pages do not overlap |
| TC-407 | Filters | `GET /bookings?eventId=` / `?status=` | `findAll` `where` | `cancelled` returns `[]` (O7) |
| TC-408 | Same event booked several times | `POST` ×3, `GET /events/:id` | `withPersonalSeats` | 3 distinct refs; seats drop by the sum of quantities |

#### Business rules that need the database

| TC | Title | Endpoints | Code | Assertion |
|---|---|---|---|---|
| TC-104 | Cancel restores seats (user-created and static events) | `GET /events/:id`, `DELETE /bookings/:id` | `withPersonalSeats` (`eventService.js:6`) | Back to baseline |
| TC-105 | Clear all restores seats on every event | `DELETE /bookings` | `deleteAllForUser` | Both events back to baseline |
| TC-106 | One user's bookings don't change another's seats | two tokens | `getBookedQuantitiesForEvents(userId, …)` | User B's count is unchanged |
| TC-107 + TC-402 + TC-102 *(secondary; Unit primary)* | Limit cleanup at 9 and 10; refs unique | `POST` ×10 | `createBooking:70` | Total stays 9; oldest returns 404; 9 distinct refs |
| TC-108 *(secondary)* | Prefer a different event | `POST` ×10, two events | `findOldestUserBookingExcludingEvent` | The E1 booking is the one deleted |
| TC-109 | Same-event fallback burns seats | user-created event only | `decrementSeats` (`eventRepository.js:68`) | 91 → 90; after clear all 99, not 100 |
| TC-403 | Fallback with old quantity 5, new 1 | user-created event only | same | Count **rises** 87 → 90 (O6). Mark `test.fail()` until fixed |
| TC-312 *(secondary)* | Failed booking at the limit | `POST` with too many seats, then with an unknown event | `createBooking:70-90` | Expected 9 bookings left. `test.fail()` until O5 is fixed |
| TC-110 | List shows only own bookings | `GET /bookings` as A and as B | `findAll` `where: { userId }` | No overlap |
| TC-111 | Clear all deletes only own | `DELETE /bookings` as B | `deleteAllForUser(userId)` | A's bookings are unchanged |
| TC-112 | Event deletion cascades | `DELETE /events/:id` | Prisma `onDelete: Cascade` | Its bookings return 404 |
| TC-114 | Cancel deletes the row | `DELETE`, then `GET /bookings/:id` | `bookingRepository.delete` | 404; total drops by 1 |
| TC-404 | Clear all with nothing to clear | `DELETE /bookings` | `clearAllBookings` | 200, `"0 booking(s) cleared"` |

#### Security

| TC | Title | Endpoint | Enforcement point | Assertion |
|---|---|---|---|---|
| TC-201 | Cross-user view by id and by ref | `GET /bookings/:id`, `/ref/:ref` | `bookingService.js:57, 64` | 403; body has no booking fields |
| TC-202 + TC-203 | Cross-user cancel | `DELETE /bookings/:id` | `findById(id, userId)` (`bookingService.js:127`) | 404 (O3), and A's booking still exists. Annotate TC-203's question on the test |
| TC-204 | No token, all 6 endpoints | all booking routes | `authMiddleware` | 401 `"Unauthorized"`; parametrize over endpoints |
| TC-205 | Bad tokens | `GET /bookings` | `authMiddleware` `jwt.verify` | 401 `"Invalid or expired token"`; expired and wrong-secret cases on localhost only |
| TC-208 | Query parameters can't widen scope | `GET /bookings?userId=…&eventId=…&limit=1000` | `findAll` forces `userId` | Only A's bookings |
| TC-209 | Guessing ids | `GET /bookings/:n` | `getBookingById` | Only 403 or 404; never booking data |
| TC-210 | No leaked internals | `GET /bookings/abc` | `errorHandler` production branch | If 500, the body is exactly `{ success: false, error: "Internal server error" }` |

#### Negative

| TC | Title | Endpoint | Assertion |
|---|---|---|---|
| TC-300 | Booking doesn't exist | `GET /bookings/999999999` | 404 `"Booking with id 999999999 not found"` |
| TC-302 | Cancel twice | `DELETE /bookings/:id` ×2 | Second call 404 |
| TC-303 | Unknown reference | `GET /bookings/ref/Z-ZZZZZZ` | 404 |
| TC-304 | Non-numeric id | `GET`/`DELETE /bookings/abc` | Expect 4xx; `test.fail()` while it returns 500 (O4) |
| TC-311 | Malformed filters | `?eventId=abc`, `?page=-1` | Expect 400; `test.fail()` while it returns 500 (O4) |
| TC-411 | Reference case sensitivity | `GET /bookings/ref/<lowercase>` | Record the actual status; annotate as a product question |

### 3.3 Component (24)

**Interim implementation:** `tests/booking-ui-states.spec.js`, Playwright with `page.route('**/api/**', …)` serving fixture JSON. Set the JWT with `page.addInitScript(() => localStorage.setItem('eventhub_token', 'x'))` and mock `GET /auth/me` so `AuthGuard` lets the page render. These tests need no backend and no test data. Mock against both the deployed API host and `localhost:3001` (match on the path).

| TC | Title | Component / source | Mocked state | Assertion |
|---|---|---|---|---|
| TC-008 | Refund for 3 tickets | `RefundEligibility` (`[id]/page.tsx:21`) | booking `quantity: 3` | `refund-result` has "Group bookings (3 tickets) are non-refundable." |
| TC-400 | Refund boundary 1 and 2 | same | quantities 1 and 2 | Eligible vs not eligible |
| TC-401 | Refund for 10 | same | `quantity: 10` | "(10 tickets)" |
| TC-504 | Refund state machine | same | `quantity: 1` | Button hidden after click → `refund-spinner` → `refund-result` (assertion timeout 6 s); the button is back after a reload |
| TC-009 | Back links | `[id]/page.tsx` breadcrumb and back button | one booking | Both links point to `/bookings` |
| TC-113 | Dialog text per surface | `BookingCard.jsx`, `[id]/page.tsx`, `admin/bookings/page.tsx` `ConfirmDialog` | `bookingRef: 'T-ABC123', quantity: 3` | The three description strings |
| TC-305 | Dismiss the cancel dialog | `ConfirmDialog` | one booking; count `DELETE` requests | 0 requests; card still shown |
| TC-306 | Dismiss the clear-all confirm | `bookings/page.tsx` `handleClearAll` | `page.once('dialog', d => d.dismiss())` | 0 `DELETE /bookings` requests |
| TC-307 | Clear all fails | `handleClearAll` (`try/finally`) | `DELETE /bookings` returns 500 | Expected an error message: `test.fail()` (O1). Also assert the button returns to "Clear all bookings" |
| TC-308 | Cancel fails | `BookingCard` / detail `onError` | `DELETE` returns 500 `{ error: 'Server exploded' }` | Toast "Server exploded"; dialog closed; booking still shown; URL unchanged |
| TC-415 | Cancel an already-deleted booking | `BookingCard` `onError` | `DELETE` returns 404 | Error toast; dialog closed (same test as TC-308, with a 404 variant) |
| TC-309 | List fails to load, then retry | `bookings/page.tsx` `isError` | `GET /bookings` 500 twice (React Query `retry: 1`), then 200 | "Couldn't load bookings", then the list after "Retry" |
| TC-310 | Detail page 500 | `[id]/page.tsx` `is403` | `GET /bookings/:id` 500 | Shows "Booking not found"; annotate as a UX question |
| TC-409 | Double-click confirm | `ConfirmDialog` `isLoading` | `DELETE` delayed 1 s | Exactly 1 `DELETE` request |
| TC-410 | Long text | `BookingCard` `truncate` | 200-character title | Price and buttons are within the viewport. Optional, P3 |
| TC-414 | Whole-dollar rounding | `fmt_price` | `price: '99.50', totalPrice: '298.50', quantity: 3` | Shows $100 and $299 (O12); annotate |
| TC-500 | Loading skeletons | `BookingCardSkeleton` | `GET /bookings` delayed 2 s | 5 skeletons, then cards |
| TC-501 | Empty state | `bookings/page.tsx` | `data: []` | "No bookings yet" and the "Browse Events" link |
| TC-502 | Clear-all control states | `handleClearAll` `clearing` state | `DELETE` delayed 2 s | "Clearing…" and disabled; shown even when the list is empty |
| TC-505 | No booking-limit banner | `bookings/page.tsx` | 9 bookings | No text containing "9 bookings". Annotate as a doc conflict |
| TC-506 | Pagination hidden | `Pagination.jsx:21` | `totalPages: 1` | No pagination controls |
| TC-507 | Badge and Cancel by status | `BookingCard`, `Badge` | `status: 'confirmed'` and `'cancelled'` | Cancelled: red badge, no Cancel button. Only reachable with mocks (O7) |
| TC-509 | Admin "Cancelled" filter | `admin/bookings/page.tsx` | `?status=cancelled` returns `[]` | "No bookings found" |
| TC-510 | Admin count and empty state | `admin/bookings/page.tsx` | `total: 0`, then `total: 1` | "0 total bookings", then one row |

### 3.4 E2E journeys (19 TCs, 12 tests)

Two files. `tests/booking-flow.spec.js` already contains J1–J3 and should keep them. Put J4–J9 in `tests/booking-management.spec.js`, **replacing** its current contents (see §5). Each test logs in through the UI, sets up data through the API, and deletes its events in `afterEach`.

Selectors (all verified in source): `booking-card`, `booking-id`, `cancel-booking-btn`, `confirm-dialog-yes`, `check-refund-btn`, `refund-spinner`, `refund-result`, `nav-bookings`, `event-table-row`, `delete-event-btn`, `.booking-ref` (no test id), `#ticket-count`, `.confirm-booking-btn`.

**J1: Book → confirmation → My Bookings → card → detail** (TC-010, TC-001, TC-003; smoke for TC-100 and TC-103). *Exists in `booking-flow.spec.js`.*
1. Create event "Aurora …" (price 1499) through the API; open `/events/<id>`; click `+` so `#ticket-count` is 2; fill the form; click `.confirm-booking-btn`.
2. `.booking-ref` matches `^A-[A-Z0-9]{6}$`; click "View My Bookings"; the URL ends with `/bookings`.
3. The card filtered by ref contains the title, "confirmed", "2 tickets" and "$2,998".
4. Click "View Details": the h1 is the title, the breadcrumb has the ref, and "Customer Details" and "$2,998" are visible.

**J2: Cancel from detail → toast → redirect → empty → old URL** (TC-005, TC-405, TC-301, TC-508; smoke for TC-104). *Exists.*
1. Create an event and a 2-ticket booking through the API; record the seats.
2. Open the detail page from the card; click "Cancel Booking", then `confirm-dialog-yes`.
3. Toast "Booking cancelled successfully"; URL `/bookings`; "No bookings yet"; 0 cards.
4. Seats are back to baseline (API). `goto /bookings/<id>` shows "Booking not found".

**J3: Cancel from a list card; the other booking survives** (TC-004, TC-508). *Exists.*
1. Two events, one booking each, through the API. 2 cards.
2. `cancel-booking-btn` on the first card, then `confirm-dialog-yes`. Toast; still on `/bookings`; 1 card left, the one kept.

**J4: Clear all through the UI** (TC-006, TC-503; secondary for TC-105). *New.*
1. Two events; one booking on each through the API. Open `/bookings`; 2 cards.
2. `page.waitForRequest(r => r.method() === 'DELETE' && r.url().endsWith('/bookings'))` while accepting the dialog (`page.once('dialog', d => d.accept())`) and clicking "Clear all bookings".
3. The request has an `authorization` header starting with `Bearer `. "No bookings yet" appears with no reload.
4. Click the `nav-events` link, then the event (client-side navigation, within 30 s). Expected: the seat count is back to baseline. Today it may be stale (O2). Mark this step with `test.info().annotations` and assert the API value instead of the UI value until O2 is fixed.

**J5: Refund check on a real booking** (TC-007). *New.* Only E2E for refunds; the rule itself is covered at the Component layer.
1. A 1-ticket booking through the API; open `/bookings/<id>`.
2. Click `check-refund-btn`; `refund-spinner` is visible; `refund-result` contains "Eligible for refund." (assertion timeout 6 s). No fixed waits.

**J6: Admin bookings: view and cancel** (TC-012, TC-013, TC-508). *New.*
1. Two bookings through the API. Open `/admin/bookings`; "2 total bookings".
2. Click "View" on the row with ref R; the modal title is "Booking — R"; close it.
3. Click "Cancel" on that row, then `confirm-dialog-yes`. Toast "Booking cancelled"; "1 total bookings"; R is gone.

**J7: Cross-user access in the UI** (TC-200, TC-511). *New.* Two tests:
1. *Access denied:* as User A, create an event and booking through the API (keep the id). Log in as User B in a fresh context. `goto /bookings/<id>`: "Access Denied" and "You are not authorized to view this booking." appear, and the page does not contain A's ref or customer name. Count the `GET /bookings/<id>` responses: expect 2 (one retry, O14). Clean up A's event with A's token.
2. *Not leaked in the list:* User B's `/bookings` does not contain A's ref.

**J8: Auth guards** (TC-206, TC-207). *New.* Two tests:
1. *Logged out:* in a fresh context, `goto` `/bookings`, `/bookings/1` and `/admin/bookings`; each ends on `/login`.
2. *Token revoked:* log in, create a booking, open `/bookings`, set `localStorage.eventhub_token = 'invalid'`, cancel the booking through the dialog. The URL becomes `/login` and the token is removed. Log in again; the booking is still there (API).

**J9: Cross-page cache defects** (TC-412, TC-413). *New.* Both are expected to fail today, so mark them `test.fail()` with the observation id.
1. *TC-412:* cancel from the detail page, then `page.goBack()`. Expected "Booking not found"; today the cached booking is shown (O9).
2. *TC-413:* open `/bookings` (one booking for event E), go to `/admin/events`, delete E through `delete-event-btn` and `confirm-dialog-yes`, then click `nav-bookings`. Expected 0 cards; today E's booking can still show (O8).

---

## 4. Defense in depth for critical rules

| Rule | Unit | API | Component | E2E |
|---|---|---|---|---|
| Booking ref prefix (business-rules §7) | TC-100, 101, 416 | TC-107 (prefix and uniqueness of 9 refs) | — | J1 (`^A-`) |
| Total = price × quantity (§9) | TC-103 | TC-408 (check `totalPrice` on each booking) | TC-414 (display) | J1 ("$2,998") |
| 9-booking limit (§4) | TC-107, 108, 402, 312 | TC-107, 108, 109, 312, 403 | — | — |
| Per-user seats and restore on cancel (§6, §4) | TC-109 (decrement call) | TC-104, 105, 106, 408 | — | J2, J4 |
| Cross-user isolation (§2) | TC-202 (`NotFoundError`) | TC-110, 111, 201, 202, 208, 209 | — | J7 |
| Authentication on every route | — | TC-204, 205 | — | J8 |
| Refund eligibility (§8, client only) | — (inline; becomes Unit if extracted) | — | TC-008, 400, 401, 504 | J5 |

The 9-booking limit has no E2E coverage on purpose: through the UI it would take 10 bookings (over a minute), and nothing about it is visible beyond the list count, which the API tests already check.

---

## 5. Decision rationale for contested assignments

| TC(s) | Options considered | Decision | Reason |
|---|---|---|---|
| TC-100 ref prefix | Unit / API / E2E | **Unit**, with API and E2E smoke | `randomRef` is a pure function. It is a headline business rule, so J1 also checks the ref with a title chosen by the test, which makes the expected prefix certain. |
| TC-107/108 limit cleanup | Unit / API | **Unit** for which booking is chosen, **API** for the real result | The choice is pure branching on repository results (`bookingService.js:70-80`). Whether a booking actually disappears depends on Prisma `orderBy createdAt`, which only the database shows. |
| TC-109/403 seat burning | Unit / API | **API** | The bug (O6) is in how a database column and a computed value combine. A unit test would assume the arithmetic it is meant to check. |
| TC-312 prune before checks | Unit / API | **Unit** primary | The unit test pins down the exact order of calls and fails clearly once fixed. The API test confirms the effect a user would see. |
| TC-104/105 seats restored | API / E2E | **API**, with E2E smoke in J2/J4 | The rule is server-side. The UI only shows the number, and J2 already reads it. |
| TC-105 stale seats after clear all (O2) | Component / E2E | **E2E** step in J4 | Staleness spans two pages and the React Query cache; a single component cannot show it. |
| TC-007 vs TC-008 refund | Component / E2E | TC-007 **E2E** (J5), the rest **Component** | One E2E confirms that the real booking's quantity reaches the component. Every other refund case is client-only logic and belongs at the lowest layer. |
| TC-200 cross-user UI | API / E2E | **E2E** (J7), with API TC-201 | The 403 is an API fact, but "Access Denied" with no leaked data is a UI promise in the domain skill (Flow 6). Kept at both layers because it is a security rule. |
| TC-206/207 auth redirects | Component / E2E | **E2E** | They depend on `AuthGuard` in the root layout, routing, and the axios interceptor working together. These tests are cheap (no data for TC-206). |
| TC-305–310, 409, 500–510 | E2E / Component | **Component** (interim Playwright with mocks) | They need forced server errors or delays that a real backend cannot produce reliably. With mocks they are deterministic and need no data. |
| TC-412/413 stale caches | Component / E2E | **E2E**, `test.fail()` | Both defects come from navigating between pages while the React Query cache is alive. Only a full browser session shows them. |
| TC-415 two tabs | E2E / Component | **Component** (folded into TC-308) | The user-visible result is the 404 error path, which a mocked response reproduces without two tabs. |
| TC-508 toast text | Component / E2E | **E2E** (J2, J3, J6) | Those journeys already reach each toast; separate component tests would duplicate them. |
| TC-002 order | API / E2E | **API** | Order comes from `orderBy`; the UI renders the array as it is. |

---

## 6. Anti-patterns in the existing tests

### `tests/booking-management.spec.js` (replace with J4–J9)

| # | Anti-pattern | Where | Fix |
|---|---|---|---|
| A1 | **A hardcoded `BASE_URL`** ignores `baseURL` in the config, so the file cannot run against localhost without editing | line 3 | Use relative paths |
| A2 | **Depends on seeded data:** books "the first available event" on the deployed site, whose static events differ from `seed.js` and can sell out | `bookEvent()` | Create an event through the API for each test, delete it in `afterEach` |
| A3 | **UI used for setup:** clears bookings through the UI "Clear all bookings" control before every test | `clearBookings()` | `DELETE /api/bookings` through `request`; test the UI control once, in J4 |
| A4 | **Non-web-first check:** `isVisible().catch(() => false)` takes a snapshot while the list may still be loading | `clearBookings()` line 58 | Removed by A3's fix |
| A5 | **A business rule tested only at E2E:** the ref prefix with whatever title the first event has; `new RegExp` with an unescaped prefix breaks for titles starting with `(`, `+` or `.` | "TC-102" | Unit TC-100/101/416 plus J1 with a known title |
| A6 | **Styling-class locator:** `span.font-mono.font-bold` | "TC-002" | `getByRole('navigation').getByText(ref)` |
| A7 | **Copied code:** the booking steps are repeated inline instead of calling `bookEvent()` | "TC-006" | Shared helpers or fixtures |
| A8 | **Test ids don't match the scenarios.** Its "TC-002" is now TC-003, "TC-003" is TC-005, "TC-004" is TC-006, "TC-006" is TC-010, and "TC-102" is TC-100 | test titles | Use the ids in this document |
| A9 | **Duplicate coverage:** its TC-001, 002, 003 and 006 repeat J1–J3 in `booking-flow.spec.js` | whole file | Replace the file with J4–J9 |
| A10 | `console.log` in tests | `bookEvent()`, "TC-102" | Remove; use `test.info().annotations` if needed |

### `tests/booking-flow.spec.js` (keep)

The file is in good shape: API setup and cleanup, relative URLs, web-first assertions, and test-specific events. Two issues:

| # | Issue | Fix |
|---|---|---|
| B1 | The comments in the header and J2/J3 use old scenario ids: "TC-103 seats" is now **TC-104**, J3's "TC-006" is now **TC-004**, and J2 should also list **TC-508** | Update the comments |
| B2 | `login`, `auth`, `createEventViaApi` and the other helpers are needed by every new spec | Move them to `tests/helpers/api.js` (or a Playwright fixture) before writing J4–J9 and the API suite |

### Missing test layers

- **No unit or component tests at all.** All coverage is currently E2E: an ice-cream cone. This plan moves 34 TCs below E2E (§3.1, §3.3).
- **No API-only spec.** Status codes and isolation (TC-201–209) are not tested anywhere; they belong in `tests/booking-api.spec.js` (§3.2).
- **No cross-user test** at any layer. J7 and TC-201/202 are the highest-value additions.

---

## 7. Order of work

1. Move the shared helpers to `tests/helpers/` (B2), and fix the comments in `booking-flow.spec.js` (B1).
2. `tests/booking-api.spec.js` (§3.2): the most coverage for the effort, and it confirms defects O3–O6 first.
3. Replace `tests/booking-management.spec.js` with J4–J9 (§3.4).
4. `tests/booking-ui-states.spec.js`: the interim component tests (§3.3).
5. Set up `node:test` and export the two helpers; write §3.1.
6. Later: Vitest + React Testing Library, then move §3.3 off Playwright.
