# EventHub — Booking Management Test Scenarios

Generated: 2026-12-23
Scope: Booking management (domain Flow 4): the bookings list, booking detail, cancel, clear all, refund eligibility and the admin bookings page, plus the booking-side sandbox rules (9-booking cap, per-user seat counts, cross-user isolation). Creating a booking is in scope only where it feeds these rules.

Sources: `eventhub-domain` skill (`SKILL.md`, `business-rules.md`, `user-flows.md`), `backend/src/services/bookingService.js`, `backend/src/repositories/bookingRepository.js`, `backend/src/routes/bookingRoutes.js`, `backend/src/controllers/bookingController.js`, `backend/src/validators/bookingValidator.js`, `backend/src/middleware/{authMiddleware,errorHandler}.js`, `frontend/app/bookings/page.tsx`, `frontend/app/bookings/[id]/page.tsx`, `frontend/app/admin/bookings/page.tsx`, `frontend/components/bookings/BookingCard.jsx`, `frontend/lib/hooks/useBookings.ts`, `frontend/lib/providers.jsx`.

**Test data:** The deployed site's static events differ from `seed.js`, so every scenario that needs an event should create its own through `POST /api/events` and delete it afterwards. User A is `rahulshetty1@gmail.com` and User B is `rahulshetty1@yahoo.com`, both with password `Magiclife1!`. All specs share User A, so run them serially.

---

## Code observations that affect these scenarios

Where the code and the domain docs disagree, the scenarios follow the code. Each observation lists the scenarios it affects. Items marked *probable* were read from the code but not run.

| # | Observation | Where | Scenarios |
|---|---|---|---|
| O1 | **"Clear all bookings" has no error handling.** `handleClearAll` uses `try/finally` with no `catch`, so a failed request shows no message, causes an unhandled promise rejection, and skips the refetch. The request itself is authenticated: `bookings.ts` imports `./client`, which Next resolves to the axios `client.js` (it attaches the JWT) rather than `client.ts`. *An earlier version of this file said the request had no token; that was wrong.* | `frontend/app/bookings/page.tsx` | TC-006, TC-307 |
| O2 | **Clear all refreshes only the bookings list.** It calls `refetch()` on the bookings query, while a single cancel invalidates both `bookings` and `events`. Seat counts on `/events` and `/events/:id` can stay stale for up to the 30 s `staleTime`. | `bookings/page.tsx` vs `useCancelBooking` | TC-105 |
| O3 | **A cross-user cancel returns 404, while a cross-user view returns 403.** `cancelBooking` looks the booking up with `findById(id, userId)`, which already filters by owner, so its `ForbiddenError` branch can never run. | `bookingService.cancelBooking` | TC-202, TC-203 |
| O4 | **Malformed ids and filters probably return 500.** `Number('abc')` is `NaN` and a negative `page` gives a negative `skip`; Prisma rejects both with errors that `errorHandler` does not map to 4xx. Affected: `GET/DELETE /bookings/:id` with a non-numeric id, `GET /bookings?eventId=abc`, `GET /bookings?page=-1`. *Probable.* | `bookingRepository` | TC-304, TC-311 |
| O5 | **A booking that fails at the 9-booking cap still deletes the oldest booking.** `createBooking` prunes before it checks that the event exists and has enough seats, and the steps are not in a transaction. Body-validation failures (400 from `bookingValidator`) happen before the service and do not prune. | `bookingService.createBooking` | TC-312 |
| O6 | **The same-event fallback can move the seat count the wrong way and leaks across users.** `decrementSeats` updates the shared `availableSeats` column. The user's visible count changes by `+old − 2×new` (old = pruned booking's quantity, new = this booking's), so it rises when `old > 2×new`. On a static event every user loses those seats, which breaks isolation (TC-106). `availableSeats` can go negative in the DB; the API clamps the displayed value at 0. Run these only against a user-created event. | `bookingService.createBooking`, `eventRepository.decrementSeats` | TC-109, TC-403 |
| O7 | **Booking status is always `confirmed`.** Cancelling deletes the row instead of setting a status, so the admin "Cancelled" filter is always empty, and the red status badge and the hidden-Cancel-button branches can never show. | `bookingService.cancelBooking`, `admin/bookings/page.tsx` | TC-114, TC-507, TC-509 |
| O8 | **Deleting an event does not refresh the bookings list.** `useDeleteEvent` invalidates only `events`. Its bookings are deleted by cascade, but `/bookings` can keep showing them for up to 30 s, and their "View Details" leads to "Booking not found". | `lib/hooks/useEvents.ts` | TC-413 |
| O9 | **A cancelled booking stays in the detail-page cache.** Cancelling invalidates `bookings` and `events` but not `['booking', id]`. Pressing Back to `/bookings/:id` within 30 s shows the deleted booking with a working Cancel button. | `useCancelBooking`, `bookings/[id]/page.tsx` | TC-412 |
| O10 | **The bookings page has no sandbox banner**, although `business-rules.md` §5 says it has one; the only banner is on `/events`. Because the list page size is 10 (15 on admin) and the cap is 9, pagination never appears through normal use. | `bookings/page.tsx`, `admin/bookings/page.tsx` | TC-505, TC-506 |
| O11 | **The domain docs are partly stale.** `business-rules.md` §6 says static events have a fixed seat count, but the code computes per-user seats for every event. `user-flows.md` lists 10 seeded events; `seed.js` has 3. | `eventService.withPersonalSeats`, `seed.js` | TC-104, TC-106 |
| O12 | **Prices are shown in whole dollars.** `fmt_price` uses `maximumFractionDigits: 0`, so with a price like $99.50 the displayed unit price and total do not multiply out. | `BookingCard.jsx`, `bookings/[id]/page.tsx` | TC-414 |
| O13 | **Booking-ref lookup is probably case-insensitive**, because MySQL's default collation is. `GET /bookings/ref/t-abc123` would then find `T-ABC123`. *Probable.* | `bookingRepository.findByRef` | TC-411 |
| O14 | **Error states appear after one retry.** React Query is set to `retry: 1`, so "Access Denied" and "Booking not found" show only after the failed request is retried once. | `lib/providers.jsx` | TC-511 |

---

## Happy Path

### TC-001: View the bookings list
**Category**: Happy Path
**Priority**: P0
**Preconditions**: User A is logged in and has at least one booking
**Steps**:
1. Navigate to `/bookings`
**Expected Results**: The heading "My Bookings" is visible. Each `booking-card` shows the booking ref (`.booking-ref`), a "confirmed" badge, `#<id>` (`booking-id`), the event title, the event date, the ticket count ("1 ticket" or "N tickets"), the city, "Booked <date>", the total price, a "View Details" link and a "Cancel Booking" button (`cancel-booking-btn`).
**Business Rule**: Flow 4: Manage Bookings
**Suggested Layer**: E2E

### TC-002: Bookings are listed newest first
**Category**: Happy Path
**Priority**: P1
**Preconditions**: User A has no bookings; one user-created event exists
**Steps**:
1. Create bookings B1, B2 and B3 in that order
2. Call `GET /api/bookings`
3. Navigate to `/bookings`
**Expected Results**: The API returns B3, B2, B1 in that order. The cards on `/bookings` appear in the same order.
**Business Rule**: Code: `findAll` orders by `createdAt desc`
**Suggested Layer**: API

### TC-003: View the booking detail page
**Category**: Happy Path
**Priority**: P0
**Preconditions**: User A has a booking
**Steps**:
1. On `/bookings`, click "View Details" on the booking's card
**Expected Results**: The URL is `/bookings/<id>`. The breadcrumb reads "My Bookings / <ref>". The header shows the ref, a "confirmed" badge, the event title and a "Cancel Booking" button. The sections show: Event Details (event, category, date, venue, city), Customer Details (name, email, phone as entered), Payment Summary (tickets, price per ticket, total paid), Refund, and Booking Information (booked on, `#<id>`).
**Business Rule**: Flow 4 step 3–4
**Suggested Layer**: E2E

### TC-004: Cancel a booking from its list card
**Category**: Happy Path
**Priority**: P0
**Preconditions**: User A has two bookings
**Steps**:
1. Navigate to `/bookings`
2. Click "Cancel Booking" on the first card
3. Click "Yes, cancel it"
**Expected Results**: The dialog "Cancel this booking?" opens before anything is deleted. After confirming, the toast "Booking cancelled successfully" appears, the dialog closes, the card is removed without a page reload, and the other booking remains.
**Business Rule**: Flow 4 step 6; booking deletion
**Suggested Layer**: E2E

### TC-005: Cancel a booking from the detail page
**Category**: Happy Path
**Priority**: P0
**Preconditions**: User A has a booking
**Steps**:
1. Navigate to `/bookings/<id>`
2. Click "Cancel Booking", then "Yes, cancel it"
**Expected Results**: The toast "Booking cancelled successfully" appears and the browser goes to `/bookings`, where the booking is no longer listed.
**Business Rule**: Flow 4 step 6
**Suggested Layer**: E2E

### TC-006: Clear all bookings
**Category**: Happy Path
**Priority**: P0
**Preconditions**: User A has at least two bookings
**Steps**:
1. Navigate to `/bookings`
2. Click "Clear all bookings" and accept the browser confirm "Clear all your bookings? This cannot be undone."
**Expected Results**: `DELETE /api/bookings` is sent with an `Authorization: Bearer` header and returns 200 with "N booking(s) cleared". The list is replaced by the "No bookings yet" empty state without a page reload.
**Business Rule**: business-rules §4: "Clear All Bookings" removes all bookings in one go
**Suggested Layer**: E2E

### TC-007: Refund check for a single-ticket booking
**Category**: Happy Path
**Priority**: P1
**Preconditions**: User A has a booking with quantity 1
**Steps**:
1. Navigate to `/bookings/<id>`
2. Click "Check eligibility for refund?" (`check-refund-btn`)
**Expected Results**: `refund-spinner` shows "Checking your refund eligibility…". After about 4 s, `refund-result` shows "Eligible for refund. Single-ticket bookings qualify for a full refund." in green. No network request is sent.
**Business Rule**: business-rules §8: quantity 1 is eligible
**Suggested Layer**: E2E

### TC-008: Refund check for a multi-ticket booking
**Category**: Happy Path
**Priority**: P1
**Preconditions**: User A has a booking with quantity 3
**Steps**:
1. Navigate to `/bookings/<id>`
2. Click "Check eligibility for refund?"
**Expected Results**: After the spinner, `refund-result` shows "Not eligible for refund. Group bookings (3 tickets) are non-refundable." in red.
**Business Rule**: business-rules §8: quantity > 1 is not eligible
**Suggested Layer**: E2E

### TC-009: Move between the detail page and the list
**Category**: Happy Path
**Priority**: P2
**Preconditions**: User A has a booking
**Steps**:
1. Open `/bookings/<id>` and click "← Back to My Bookings"
2. Open it again and click the "My Bookings" breadcrumb
**Expected Results**: Both actions go to `/bookings` and the list shows the booking.
**Business Rule**: Flow 4
**Suggested Layer**: E2E

### TC-010: A new booking appears in the list from its confirmation
**Category**: Happy Path
**Priority**: P0
**Preconditions**: User A is logged in; a user-created event exists
**Steps**:
1. Book 2 tickets on `/events/<id>`
2. Note the ref on the confirmation card
3. Click "View My Bookings"
**Expected Results**: The browser goes to `/bookings`. The first card has the same ref, "2 tickets" and the same event title.
**Business Rule**: business-rules §1: after booking, the user can view bookings via "View My Bookings"
**Suggested Layer**: E2E

### TC-011: Fetch a booking by reference
**Category**: Happy Path
**Priority**: P1
**Preconditions**: User A has a booking with ref R
**Steps**:
1. Call `GET /api/bookings/ref/R` as User A
**Expected Results**: 200 with `{ success: true, data }`, where `data.bookingRef` is R, the id matches, and `data.event` is included.
**Business Rule**: Code: `getBookingByRef`
**Suggested Layer**: API

### TC-012: The admin bookings page lists bookings and opens a detail modal
**Category**: Happy Path
**Priority**: P1
**Preconditions**: User A has two bookings
**Steps**:
1. Navigate to `/admin/bookings`
2. Click "View" on a row
**Expected Results**: The heading is "Manage Bookings" with "2 total bookings" beneath it. The table has the columns Ref, Customer, Event, Qty, Total, Status, Date and Actions. The modal is titled "Booking — <ref>" and shows the reference, status, event, customer, ticket and total fields matching the row.
**Business Rule**: Code: `admin/bookings/page.tsx`
**Suggested Layer**: E2E

### TC-013: Cancel a booking from the admin bookings page
**Category**: Happy Path
**Priority**: P1
**Preconditions**: User A has two bookings
**Steps**:
1. On `/admin/bookings`, click "Cancel" on a row, then "Yes, cancel it"
**Expected Results**: The toast "Booking cancelled" appears, the row disappears, and the count reads "1 total bookings".
**Business Rule**: Booking deletion
**Suggested Layer**: E2E

### TC-014: List response shape and pagination fields
**Category**: Happy Path
**Priority**: P1
**Preconditions**: User A has 3 bookings
**Steps**:
1. Call `GET /api/bookings?page=1&limit=2`
2. Call `GET /api/bookings?page=2&limit=2`
**Expected Results**: Both return 200 with `{ success: true, data, pagination: { total: 3, page, limit: 2, totalPages: 2 } }`. Page 1 has 2 bookings and page 2 has 1; no booking appears on both. Each booking includes its `event`.
**Business Rule**: Code: `bookingService.getBookings`
**Suggested Layer**: API

---

## Business Rules

### TC-100: The booking ref starts with the event title's first letter
**Category**: Business Rule
**Priority**: P0
**Preconditions**: User A has created an event titled "Tech Summit QA"
**Steps**:
1. Book the event
2. Open the booking on `/bookings` and on `/bookings/<id>`
**Expected Results**: The ref matches `^T-[A-Z0-9]{6}$` in the API response, on the list card and on the detail page.
**Business Rule**: business-rules §7: the first letter comes from the event title
**Suggested Layer**: API

### TC-101: The ref prefix is uppercased for a lowercase title
**Category**: Business Rule
**Priority**: P1
**Preconditions**: User A has created an event titled "jazz night"
**Steps**:
1. Book the event
**Expected Results**: The ref starts with "J-", not "j-".
**Business Rule**: business-rules §7: uppercase first letter
**Suggested Layer**: API

### TC-102: Booking refs are unique
**Category**: Business Rule
**Priority**: P2
**Preconditions**: User A has created one event
**Steps**:
1. Create 9 bookings for the same event
**Expected Results**: All 9 refs are different and share the same prefix.
**Business Rule**: business-rules §7: unique via collision retry
**Suggested Layer**: API

### TC-103: Total price equals the event price times quantity
**Category**: Business Rule
**Priority**: P0
**Preconditions**: User A has created an event priced at 250
**Steps**:
1. Book 4 tickets
2. Check the API response, the list card, the detail page's Payment Summary and the admin row
**Expected Results**: `totalPrice` is 1000. The card, the detail page ("Total Paid") and the admin row show $1,000; the detail page shows "Price per ticket" $250 and "Tickets" 4.
**Business Rule**: business-rules §9: `totalPrice = price × quantity`
**Suggested Layer**: API

### TC-104: Cancelling a booking restores the user's available seats
**Category**: Business Rule
**Priority**: P0
**Preconditions**: User A has created an event with 50 seats and has no bookings for it
**Steps**:
1. Book 3 tickets; check the available seats on `/events/<id>`
2. Cancel the booking from `/bookings`
3. Revisit `/events/<id>`
**Expected Results**: Available seats go from 50 to 47 after booking and back to 50 after cancelling. The same applies to a static event, because the code computes seats per user for every event (O11).
**Business Rule**: business-rules §4: cancellation immediately frees seats; per-user seat calculation
**Suggested Layer**: E2E

### TC-105: Clearing all bookings restores seats on every booked event
**Category**: Business Rule
**Priority**: P1
**Preconditions**: User A has created two events (50 seats each)
**Steps**:
1. Book 2 tickets for event 1 and 5 for event 2
2. Clear all bookings on `/bookings`
3. Reload `/events/<id1>` and `/events/<id2>`
**Expected Results**: Both events show 50 available seats after a reload. Without a reload, the counts may stay stale for up to 30 s because clear all does not refresh event data (O2); record this as a defect if it is reproduced.
**Business Rule**: business-rules §4; per-user seat calculation
**Suggested Layer**: E2E

### TC-106: One user's bookings do not change another user's seat count
**Category**: Business Rule
**Priority**: P0
**Preconditions**: A static event visible to both users; User B has no bookings for it
**Steps**:
1. As User B, read `availableSeats` for the event (S)
2. As User A, book 5 tickets for it
3. As User B, read `availableSeats` again
**Expected Results**: User B still sees S. User A sees 5 fewer than their own earlier count.
**Business Rule**: business-rules §2 and §6: sandbox isolation, per-user seat counts
**Suggested Layer**: API

### TC-107: The 10th booking deletes the oldest booking
**Category**: Business Rule
**Priority**: P0
**Preconditions**: User A has no bookings; two user-created events E1 and E2 exist
**Steps**:
1. Create 9 bookings alternating E1 and E2; note the oldest booking's id and ref
2. Create a 10th booking for E2
3. Call `GET /api/bookings` and `GET /api/bookings/<oldest id>`
**Expected Results**: The 10th booking returns 201. The list has a total of 9; the oldest booking is gone, and fetching it returns 404.
**Business Rule**: business-rules §4: max 9 bookings, oldest deleted first
**Suggested Layer**: API

### TC-108: The cap prefers to delete a booking for a different event
**Category**: Business Rule
**Priority**: P1
**Preconditions**: User A has no bookings; two user-created events E1 and E2 exist
**Steps**:
1. Create one booking for E2 (the oldest), then one for E1, then seven more for E2 (9 in total)
2. Create a 10th booking for E2
**Expected Results**: The E1 booking is deleted, even though the first E2 booking is older. The oldest E2 booking still exists.
**Business Rule**: Code: `findOldestUserBookingExcludingEvent` is tried first
**Suggested Layer**: API

### TC-109: At the cap, if every booking is for the same event, seats are burned permanently
**Category**: Business Rule
**Priority**: P2
**Preconditions**: User A has no bookings; one user-created event E with 100 seats (not a static event, see O6)
**Steps**:
1. Create 9 bookings of 1 ticket each for E; E shows 91 available
2. Create a 10th booking of 1 ticket for E
3. Clear all bookings, then read E's available seats
**Expected Results**: After step 2, E shows 90: the oldest booking was deleted and 1 seat was burned. After clearing, E shows 99, not 100, because the burned seat is permanent.
**Business Rule**: Code: same-event fallback calls `decrementSeats`
**Suggested Layer**: API

### TC-110: The list shows only the user's own bookings
**Category**: Business Rule
**Priority**: P0
**Preconditions**: User A and User B each have one booking
**Steps**:
1. Call `GET /api/bookings` as each user
2. Open `/bookings` and `/admin/bookings` as User A
**Expected Results**: Each user sees only their own booking; neither the API nor the UI shows the other user's ref.
**Business Rule**: business-rules §2: each user sees only their own bookings
**Suggested Layer**: API

### TC-111: Clear all deletes only the current user's bookings
**Category**: Business Rule
**Priority**: P0
**Preconditions**: User A and User B each have bookings
**Steps**:
1. As User B, call `DELETE /api/bookings`
2. As User A, call `GET /api/bookings`
**Expected Results**: User B's call reports only User B's count. User A's bookings are unchanged.
**Business Rule**: business-rules §2; code: `deleteAllForUser(userId)`
**Suggested Layer**: API

### TC-112: Deleting an event deletes its bookings
**Category**: Business Rule
**Priority**: P1
**Preconditions**: User A has created event E and booked it twice, and has one booking for another event
**Steps**:
1. Call `DELETE /api/events/<E>`
2. Call `GET /api/bookings` and `GET /api/bookings/<an E booking id>`
**Expected Results**: Only the booking for the other event remains; the E bookings return 404.
**Business Rule**: Schema: `onDelete: Cascade` from Event to Booking
**Suggested Layer**: API

### TC-113: The cancel dialog names the booking and its seat count
**Category**: Business Rule
**Priority**: P2
**Preconditions**: User A has a booking with ref R and quantity 3
**Steps**:
1. Open the cancel dialog from the list card, then from the detail page, then from the admin page
**Expected Results**: The list card dialog reads "This will cancel R and release 3 seat(s) back to the event. This action cannot be undone." The detail page dialog reads "Cancelling R will release 3 seat(s) back to the event. This cannot be undone." The admin dialog uses generic text without the ref or count.
**Business Rule**: Code: `ConfirmDialog` descriptions
**Suggested Layer**: Component

### TC-114: Cancelling deletes the booking instead of marking it cancelled
**Category**: Business Rule
**Priority**: P1
**Preconditions**: User A has two bookings
**Steps**:
1. Cancel one through `DELETE /api/bookings/<id>`
2. Call `GET /api/bookings/<id>`, `GET /api/bookings?status=cancelled` and `GET /api/bookings`
**Expected Results**: The cancel returns 200 "Booking cancelled". The cancelled booking returns 404, the cancelled filter returns an empty list, and the total drops by 1 (O7).
**Business Rule**: Code: `cancelBooking` calls `bookingRepository.delete`
**Suggested Layer**: API

---

## Security

### TC-200: User B cannot view User A's booking in the UI
**Category**: Security
**Priority**: P0
**Preconditions**: User A has a booking with id X
**Steps**:
1. Log in as User B (clear `localStorage` first)
2. Navigate to `/bookings/X`
**Expected Results**: The page shows "Access Denied" and "You are not authorized to view this booking.", with a "View My Bookings" button. None of User A's details (ref, name, email, phone) appear anywhere on the page.
**Business Rule**: Flow 6; business-rules §2: cross-user access returns 403
**Suggested Layer**: E2E

### TC-201: User B cannot read User A's booking through the API
**Category**: Security
**Priority**: P0
**Preconditions**: User A has a booking with id X and ref R
**Steps**:
1. As User B, call `GET /api/bookings/X`
2. As User B, call `GET /api/bookings/ref/R`
**Expected Results**: Both return 403 with `success: false` and an error message only; the body contains no booking data.
**Business Rule**: business-rules §2
**Suggested Layer**: API

### TC-202: User B cannot cancel User A's booking
**Category**: Security
**Priority**: P0
**Preconditions**: User A has a booking with id X
**Steps**:
1. As User B, call `DELETE /api/bookings/X`
2. As User A, call `GET /api/bookings/X`
**Expected Results**: User B gets 404 (O3). User A's booking still exists.
**Business Rule**: business-rules §2; code: `cancelBooking` scopes the lookup to the owner
**Suggested Layer**: API

### TC-203: Cross-user view and cancel return different status codes (spec question)
**Category**: Security
**Priority**: P3
**Preconditions**: As TC-202
**Steps**:
1. Compare the status codes from TC-201 and TC-202
**Expected Results**: Today, view returns 403 and cancel returns 404. Raise this with the product owner: 403 confirms that a booking id exists, while 404 hides it. The two should be consistent.
**Business Rule**: Code observation O3
**Suggested Layer**: API

### TC-204: Booking endpoints reject a missing token
**Category**: Security
**Priority**: P0
**Preconditions**: None
**Steps**:
1. Without an `Authorization` header, call `GET /api/bookings`, `GET /api/bookings/1`, `GET /api/bookings/ref/T-AAAAAA`, `POST /api/bookings`, `DELETE /api/bookings/1` and `DELETE /api/bookings`
**Expected Results**: Each returns 401 `{ success: false, error: "Unauthorized" }` and changes nothing.
**Business Rule**: All booking routes require `Bearer <jwt>`
**Suggested Layer**: API

### TC-205: Booking endpoints reject an invalid, tampered or expired token
**Category**: Security
**Priority**: P1
**Preconditions**: A valid token for User A
**Steps**:
1. Call `GET /api/bookings` with a random string, with User A's token with one character changed, with a token signed by a different secret, and with an expired token
2. Call it with `Authorization: <token>` (no "Bearer ")
**Expected Results**: The first set returns 401 "Invalid or expired token". The missing prefix returns 401 "Unauthorized".
**Business Rule**: Code: `authMiddleware`; JWT 7-day expiry
**Suggested Layer**: API

### TC-206: Logged-out visits to booking pages redirect to login
**Category**: Security
**Priority**: P0
**Preconditions**: No token in `localStorage`
**Steps**:
1. Navigate to `/bookings`, `/bookings/1` and `/admin/bookings`
**Expected Results**: Each redirects to `/login` without showing booking data.
**Business Rule**: Code: `AuthGuard` in the root layout; only `/login` and `/register` are public
**Suggested Layer**: E2E

### TC-207: Removing the token mid-session forces a new login
**Category**: Security
**Priority**: P1
**Preconditions**: User A is logged in on `/bookings` with a booking
**Steps**:
1. Replace `localStorage['eventhub_token']` with an invalid value
2. Click "Cancel Booking", then "Yes, cancel it"
**Expected Results**: The request returns 401. The app clears the token and goes to `/login`. The booking still exists after logging in again.
**Business Rule**: Code: the `client.js` 401 interceptor
**Suggested Layer**: E2E

### TC-208: Query parameters cannot widen the list to other users
**Category**: Security
**Priority**: P1
**Preconditions**: User B has created event EB and booked it
**Steps**:
1. As User A, call `GET /api/bookings?userId=<B's id>`, `GET /api/bookings?eventId=<EB>` and `GET /api/bookings?limit=1000`
**Expected Results**: Each returns only User A's bookings (none for EB).
**Business Rule**: Code: `findAll` always forces `userId` from the token
**Suggested Layer**: API

### TC-209: Guessing booking ids does not reveal other users' data
**Category**: Security
**Priority**: P2
**Preconditions**: User A's booking id is X
**Steps**:
1. As User B, call `GET /api/bookings/<n>` for n from X−5 to X+5
**Expected Results**: Every response is 403 or 404 with no booking fields. Note: ids are sequential, so the 403-versus-404 difference reveals which ids exist (see TC-203).
**Business Rule**: business-rules §2
**Suggested Layer**: API

### TC-210: Server errors do not leak internals in production
**Category**: Security
**Priority**: P3
**Preconditions**: Deployed site (NODE_ENV=production)
**Steps**:
1. Trigger the probable 500s from O4, for example `GET /api/bookings/abc`
**Expected Results**: If the response is 500, the body is exactly `{ success: false, error: "Internal server error" }` with no Prisma message or stack trace.
**Business Rule**: Code: `errorHandler` hides messages in production
**Suggested Layer**: API

---

## Negative / Error

### TC-300: View a booking that does not exist
**Category**: Negative
**Priority**: P1
**Preconditions**: User A is logged in
**Steps**:
1. Call `GET /api/bookings/999999999`
2. Navigate to `/bookings/999999999`
**Expected Results**: The API returns 404 "Booking with id 999999999 not found". The page shows "Booking not found" and "This booking doesn't exist or may have been cancelled.", with a "View My Bookings" button.
**Business Rule**: Code: `getBookingById` throws `NotFoundError`
**Suggested Layer**: E2E

### TC-301: View a booking that was just cancelled
**Category**: Negative
**Priority**: P1
**Preconditions**: User A has cancelled booking X
**Steps**:
1. Navigate directly to `/bookings/X` (a fresh page load, not Back)
**Expected Results**: The page shows "Booking not found".
**Business Rule**: Cancelling deletes the booking
**Suggested Layer**: E2E

### TC-302: Cancel a booking that is already cancelled
**Category**: Negative
**Priority**: P1
**Preconditions**: User A has cancelled booking X
**Steps**:
1. Call `DELETE /api/bookings/X` again
**Expected Results**: 404 "Booking with id X not found".
**Business Rule**: Code: `cancelBooking` throws `NotFoundError`
**Suggested Layer**: API

### TC-303: Look up an unknown booking reference
**Category**: Negative
**Priority**: P2
**Preconditions**: User A is logged in
**Steps**:
1. Call `GET /api/bookings/ref/Z-ZZZZZZ`
**Expected Results**: 404 `Booking with reference "Z-ZZZZZZ" not found`.
**Business Rule**: Code: `getBookingByRef`
**Suggested Layer**: API

### TC-304: A non-numeric booking id should return 4xx, not 500
**Category**: Negative
**Priority**: P2
**Preconditions**: User A is logged in
**Steps**:
1. Call `GET /api/bookings/abc` and `DELETE /api/bookings/abc`
2. Navigate to `/bookings/abc`
**Expected Results**: Expected: 400 or 404. Probable today: 500 (O4). The page shows "Booking not found" either way.
**Business Rule**: Code observation O4
**Suggested Layer**: API

### TC-305: Dismissing the cancel dialog keeps the booking
**Category**: Negative
**Priority**: P1
**Preconditions**: User A has a booking
**Steps**:
1. On `/bookings`, click "Cancel Booking", then close the dialog without confirming
2. Do the same on `/bookings/<id>`
**Expected Results**: No `DELETE` request is sent. The booking remains in the list and on the detail page.
**Business Rule**: `ConfirmDialog` guards cancellation
**Suggested Layer**: E2E

### TC-306: Dismissing the clear-all confirm keeps the bookings
**Category**: Negative
**Priority**: P1
**Preconditions**: User A has bookings
**Steps**:
1. Click "Clear all bookings" and dismiss the browser confirm
**Expected Results**: No `DELETE /api/bookings` request is sent; every booking remains.
**Business Rule**: Code: `if (!confirm(...)) return`
**Suggested Layer**: E2E

### TC-307: A failed clear all gives the user no feedback
**Category**: Negative
**Priority**: P2
**Preconditions**: User A has bookings; `DELETE /api/bookings` is mocked to return 500
**Steps**:
1. Click "Clear all bookings" and accept the confirm
**Expected Results**: Expected: an error message, with the bookings still listed. Today (O1): no message appears, the button returns to "Clear all bookings", and the console shows an unhandled promise rejection. Log this as a defect.
**Business Rule**: Code observation O1
**Suggested Layer**: E2E

### TC-308: A failed cancel shows an error and keeps the booking
**Category**: Negative
**Priority**: P2
**Preconditions**: User A has a booking; `DELETE /api/bookings/<id>` is mocked to return 500 with `{ error: "Server exploded" }`
**Steps**:
1. Cancel the booking from its card
2. Repeat from the detail page
**Expected Results**: Both show an error toast with "Server exploded", close the dialog, and leave the booking visible. The detail page stays on `/bookings/<id>`.
**Business Rule**: Code: `onError` handlers in `BookingCard` and the detail page
**Suggested Layer**: E2E

### TC-309: The bookings list shows a retry state when loading fails
**Category**: Negative
**Priority**: P2
**Preconditions**: `GET /api/bookings` is mocked to fail twice, then succeed
**Steps**:
1. Navigate to `/bookings`
2. Click "Retry"
**Expected Results**: After the failures, "Couldn't load bookings" and "Failed to connect to the server. Please try again." appear with a "Retry" button. After clicking it, the list loads.
**Business Rule**: Code: `isError` branch of `bookings/page.tsx`
**Suggested Layer**: E2E

### TC-310: A server error on the detail page is shown as "not found"
**Category**: Negative
**Priority**: P3
**Preconditions**: `GET /api/bookings/<id>` is mocked to return 500
**Steps**:
1. Navigate to `/bookings/<id>`
**Expected Results**: Today the page says "Booking not found", because only 403 has its own message. Raise this: a server error is not the same as a missing booking.
**Business Rule**: Code: `is403` check on the detail page
**Suggested Layer**: E2E

### TC-311: Malformed list filters should return 400, not 500
**Category**: Negative
**Priority**: P2
**Preconditions**: User A is logged in
**Steps**:
1. Call `GET /api/bookings?eventId=abc`
2. Call `GET /api/bookings?page=-1`
**Expected Results**: Expected: 400, or the filter is ignored. Probable today: 500 for both (O4).
**Business Rule**: Code observation O4
**Suggested Layer**: API

### TC-312: A failed booking at the cap still deletes the oldest booking
**Category**: Negative
**Priority**: P1
**Preconditions**: User A has exactly 9 bookings; a user-created event E with 2 available seats for User A
**Steps**:
1. Note the oldest booking's id
2. Call `POST /api/bookings` for E with quantity 5
3. Call `POST /api/bookings` with a valid body but `eventId: 999999999`
4. Call `GET /api/bookings`
**Expected Results**: Step 2 returns 400 "Only 2 seat(s) available, but 5 requested" and step 3 returns 404. Expected: the user still has 9 bookings. Probable today (O5): each failed request deleted one old booking, leaving 7. Log this as a defect. A body-validation failure (for example quantity 11) returns 400 and does not delete anything.
**Business Rule**: Code observation O5
**Suggested Layer**: API

---

## Edge Cases

### TC-400: Refund boundary at 1 and 2 tickets
**Category**: Edge Case
**Priority**: P1
**Preconditions**: None
**Steps**:
1. Render `RefundEligibility` with quantity 1 and with quantity 2, click the button, and advance timers 4 s
**Expected Results**: Quantity 1 shows "Eligible for refund."; quantity 2 shows "Not eligible for refund. Group bookings (2 tickets) are non-refundable."
**Business Rule**: business-rules §8
**Suggested Layer**: Component

### TC-401: Refund check at the maximum of 10 tickets
**Category**: Edge Case
**Priority**: P2
**Preconditions**: User A has a booking with quantity 10
**Steps**:
1. Check refund eligibility on `/bookings/<id>`
**Expected Results**: "Group bookings (10 tickets) are non-refundable."
**Business Rule**: business-rules §8; 1–10 tickets per booking
**Suggested Layer**: Component

### TC-402: The 9th booking deletes nothing; the 10th deletes one
**Category**: Edge Case
**Priority**: P1
**Preconditions**: User A has 8 bookings
**Steps**:
1. Create a 9th booking and check the list
2. Create a 10th booking and check the list
**Expected Results**: After the 9th, the total is 9 and nothing was deleted. After the 10th, the total is still 9 and exactly one booking (the oldest) was deleted.
**Business Rule**: business-rules §4: max 9 bookings
**Suggested Layer**: API

### TC-403: The same-event fallback with different quantities
**Category**: Edge Case
**Priority**: P2
**Preconditions**: User A's 9 bookings are all for user-created event E (100 seats); the oldest has quantity 5 and the rest quantity 1 (so E shows 87)
**Steps**:
1. Create a 10th booking of 1 ticket for E
2. Read E's available seats
**Expected Results**: Today, E shows 90: the count rises by 3 (`+5 − 2×1`, O6) even though a booking was just made. Raise with the product owner; the domain intent is that the count visibly drops.
**Business Rule**: Code observation O6
**Suggested Layer**: API

### TC-404: Clear all with no bookings
**Category**: Edge Case
**Priority**: P2
**Preconditions**: User A has no bookings
**Steps**:
1. Call `DELETE /api/bookings`
2. On `/bookings`, click "Clear all bookings" and accept
**Expected Results**: The API returns 200 "0 booking(s) cleared". The page still shows the button and the "No bookings yet" empty state, with no error.
**Business Rule**: Code: `clearAllBookings`
**Suggested Layer**: API

### TC-405: Cancelling the last booking shows the empty state
**Category**: Edge Case
**Priority**: P2
**Preconditions**: User A has exactly one booking
**Steps**:
1. Cancel it from `/bookings`
**Expected Results**: "No bookings yet" appears with a "Browse Events" button that goes to `/events`.
**Business Rule**: Code: empty-state branch
**Suggested Layer**: E2E

### TC-406: Pagination parameters at their boundaries
**Category**: Edge Case
**Priority**: P2
**Preconditions**: User A has 3 bookings
**Steps**:
1. Call `GET /api/bookings` with `page=0`, `limit=0`, `limit=1`, `page=99`, and `limit=abc`
**Expected Results**: `page=0` is treated as page 1. `limit=0` and `limit=abc` fall back to 10. `limit=1` gives `totalPages: 3`. `page=99` returns 200 with an empty `data` and `total: 3`.
**Business Rule**: Code: `Number(x) || default` in `getBookings`
**Suggested Layer**: API

### TC-407: Filter bookings by event and status
**Category**: Edge Case
**Priority**: P2
**Preconditions**: User A has 2 bookings for E1 and 1 for E2
**Steps**:
1. Call `GET /api/bookings?eventId=<E1>`, `?status=confirmed` and `?status=cancelled`
**Expected Results**: The eventId filter returns the 2 E1 bookings. `confirmed` returns all 3. `cancelled` returns none (O7).
**Business Rule**: Code: `findAll` filters
**Suggested Layer**: API

### TC-408: Several bookings for the same event are listed separately
**Category**: Edge Case
**Priority**: P2
**Preconditions**: User A has booked the same event three times
**Steps**:
1. Navigate to `/bookings`
**Expected Results**: Three cards, each with its own ref and id; the event's available seats drop by the sum of all three quantities.
**Business Rule**: business-rules §6: the same user can book the same event several times
**Suggested Layer**: E2E

### TC-409: Double-clicking "Yes, cancel it" sends one request
**Category**: Edge Case
**Priority**: P2
**Preconditions**: User A has a booking
**Steps**:
1. Open the cancel dialog and double-click "Yes, cancel it"
**Expected Results**: Exactly one `DELETE` is sent, and no error toast appears from a second 404.
**Business Rule**: Code: `ConfirmDialog isLoading`
**Suggested Layer**: E2E

### TC-410: Long event titles and customer names do not break the layout
**Category**: Edge Case
**Priority**: P3
**Preconditions**: A booking for an event with a 200-character title, made with a 100-character customer name
**Steps**:
1. View it on `/bookings`, `/bookings/<id>` and `/admin/bookings`
**Expected Results**: The card title is truncated; the price and buttons stay visible; nothing overflows its container.
**Business Rule**: Code: `truncate` classes
**Suggested Layer**: E2E

### TC-411: Booking-ref lookup is case-insensitive
**Category**: Edge Case
**Priority**: P3
**Preconditions**: User A has a booking with ref `T-ABC123` (use the real ref)
**Steps**:
1. Call `GET /api/bookings/ref/t-abc123`
**Expected Results**: Probable today: 200 with the booking (O13). Record the actual behaviour and confirm with the product owner which is intended.
**Business Rule**: Code observation O13
**Suggested Layer**: API

### TC-412: Going Back to a cancelled booking shows stale data
**Category**: Edge Case
**Priority**: P2
**Preconditions**: User A has a booking X
**Steps**:
1. Open `/bookings/X`, cancel it, and land on `/bookings`
2. Within 30 s, press the browser Back button
3. Click "Cancel Booking", then "Yes, cancel it"
**Expected Results**: Expected: "Booking not found". Today (O9): the cancelled booking is shown in full with a working Cancel button, and cancelling again shows an error toast from the 404. Log this as a defect.
**Business Rule**: Code observation O9
**Suggested Layer**: E2E

### TC-413: Bookings for a deleted event linger in the list
**Category**: Edge Case
**Priority**: P2
**Preconditions**: User A has booked user-created event E and has opened `/bookings` within the last 30 s
**Steps**:
1. Delete E on `/admin/events`
2. Within 30 s, go to `/bookings` through the navbar
3. Click "View Details" on the E booking, if shown
**Expected Results**: Expected: the E booking is gone. Today (O8): it can still be listed, and "View Details" shows "Booking not found". Log this as a defect.
**Business Rule**: Code observation O8
**Suggested Layer**: E2E

### TC-414: Decimal prices are shown in whole dollars
**Category**: Edge Case
**Priority**: P3
**Preconditions**: User A has created an event priced at 99.50 and booked 3 tickets
**Steps**:
1. Check the API response and the detail page's Payment Summary
**Expected Results**: The API returns `totalPrice` 298.5. The page shows "Price per ticket" $100 and "Total Paid" $299 (O12), which do not multiply out. Raise this as a display issue.
**Business Rule**: business-rules §9; code observation O12
**Suggested Layer**: E2E

### TC-415: Cancelling the same booking in two tabs
**Category**: Edge Case
**Priority**: P3
**Preconditions**: User A has a booking open on `/bookings` in two tabs
**Steps**:
1. Cancel it in tab 1
2. Cancel it in tab 2 without reloading
**Expected Results**: Tab 2 shows an error toast with the 404 message, closes the dialog, and the card disappears once the list refetches.
**Business Rule**: Code: `onError` in `BookingCard`; `cancelBooking` 404
**Suggested Layer**: E2E

### TC-416: The ref prefix for a title that does not start with a letter
**Category**: Edge Case
**Priority**: P3
**Preconditions**: User A has created events titled "2027 Expo" and "#Launch Party"
**Steps**:
1. Book each event
**Expected Results**: The refs start with "2-" and "#-". The six-character suffix is still from `A–Z0–9`. Confirm with the product owner whether non-letter prefixes are acceptable.
**Business Rule**: business-rules §7; code: `randomRef` takes the first character
**Suggested Layer**: API

---

## UI State

### TC-500: Loading skeletons on the bookings list
**Category**: UI State
**Priority**: P3
**Preconditions**: `GET /api/bookings` is delayed by 2 s
**Steps**:
1. Navigate to `/bookings`
**Expected Results**: Five pulsing skeleton cards appear, then the real cards replace them.
**Business Rule**: Code: `BookingCardSkeleton`
**Suggested Layer**: E2E

### TC-501: Empty state for a user with no bookings
**Category**: UI State
**Priority**: P1
**Preconditions**: User A has no bookings
**Steps**:
1. Navigate to `/bookings`
**Expected Results**: "No bookings yet" and "You haven't booked any events yet. Browse upcoming events and grab your tickets!" with a "Browse Events" button. No `booking-card` is present.
**Business Rule**: Code: empty-state branch
**Suggested Layer**: E2E

### TC-502: The "Clear all bookings" control
**Category**: UI State
**Priority**: P2
**Preconditions**: `DELETE /api/bookings` is delayed by 2 s
**Steps**:
1. On `/bookings`, check the control with and without bookings
2. Clear all and watch the button during the request
**Expected Results**: The control and the hint "Do this often for clean test data." are shown whether or not there are bookings. During the request the button reads "Clearing…" and is disabled; afterwards it reads "Clear all bookings" again.
**Business Rule**: Code: `clearing` state
**Suggested Layer**: E2E

### TC-503: The list updates after clear all without a reload
**Category**: UI State
**Priority**: P1
**Preconditions**: User A has 3 bookings
**Steps**:
1. Clear all bookings on `/bookings`
**Expected Results**: The cards disappear and the empty state appears with no page reload.
**Business Rule**: Code: `refetch()` after `clearAll`
**Suggested Layer**: E2E

### TC-504: The refund control moves from button to spinner to result
**Category**: UI State
**Priority**: P2
**Preconditions**: User A has a booking
**Steps**:
1. On `/bookings/<id>`, click "Check eligibility for refund?"
**Expected Results**: The button is replaced by `refund-spinner`; the button does not come back. After about 4 s the spinner is replaced by `refund-result`. Reloading the page shows the button again (the result is not saved).
**Business Rule**: business-rules §8: 4-second spinner
**Suggested Layer**: Component

### TC-505: No sandbox banner on the bookings page
**Category**: UI State
**Priority**: P3
**Preconditions**: User A has 9 bookings
**Steps**:
1. Navigate to `/bookings`
**Expected Results**: No banner about the 9-booking limit appears (O10). This contradicts `business-rules.md` §5; confirm which is intended and update either the page or the doc.
**Business Rule**: business-rules §5; code observation O10
**Suggested Layer**: E2E

### TC-506: Pagination stays hidden within the booking cap
**Category**: UI State
**Priority**: P3
**Preconditions**: User A has 9 bookings
**Steps**:
1. Navigate to `/bookings` and `/admin/bookings`
**Expected Results**: All 9 are shown on one page with no pagination controls. `/bookings?page=2` shows the empty state.
**Business Rule**: Code: `Pagination` returns nothing when `totalPages <= 1`; O10
**Suggested Layer**: E2E

### TC-507: Status badge and Cancel button for a confirmed booking
**Category**: UI State
**Priority**: P3
**Preconditions**: User A has a booking
**Steps**:
1. Check the card, the detail page and the admin row
**Expected Results**: Each shows a green "confirmed" badge and a cancel button. The red badge and the hidden-button state are unreachable through the API (O7); cover them only in a component test with a `status: "cancelled"` booking.
**Business Rule**: Code observation O7
**Suggested Layer**: Component

### TC-508: Cancellation toast text differs by page
**Category**: UI State
**Priority**: P2
**Preconditions**: User A has three bookings
**Steps**:
1. Cancel one from the list card, one from the detail page, and one from the admin page
**Expected Results**: The list and detail pages show "Booking cancelled successfully"; the admin page shows "Booking cancelled".
**Business Rule**: Code: toast calls
**Suggested Layer**: E2E

### TC-509: The admin "Cancelled" filter is always empty
**Category**: UI State
**Priority**: P2
**Preconditions**: User A has bookings, and has cancelled at least one
**Steps**:
1. On `/admin/bookings`, choose "Cancelled", then "Confirmed", then "All Statuses"
**Expected Results**: "Cancelled" shows "No bookings found" and "There are no bookings matching your filters." (O7). "Confirmed" and "All Statuses" show every remaining booking.
**Business Rule**: Code observation O7
**Suggested Layer**: E2E

### TC-510: Admin bookings count and empty state
**Category**: UI State
**Priority**: P3
**Preconditions**: User A has no bookings
**Steps**:
1. Navigate to `/admin/bookings`
2. Create a booking and reload
**Expected Results**: First "0 total bookings" and "No bookings found"; then "1 total bookings" and one row.
**Business Rule**: Code: `admin/bookings/page.tsx`
**Suggested Layer**: E2E

### TC-511: Error states on the detail page appear after one retry
**Category**: UI State
**Priority**: P3
**Preconditions**: User B is logged in; User A has booking X
**Steps**:
1. Navigate to `/bookings/X` and watch the network
**Expected Results**: Two `GET /api/bookings/X` requests are sent (React Query's `retry: 1`, O14), a spinner shows meanwhile, and then "Access Denied" appears. Tests should wait for the text with a web-first assertion, not a fixed delay.
**Business Rule**: Code observation O14
**Suggested Layer**: E2E

---

## Summary

| Category | Range | Count | P0 | P1 | P2 | P3 |
|---|---|---|---|---|---|---|
| Happy Path | TC-001–014 | 14 | 6 | 7 | 1 | 0 |
| Business Rule | TC-100–114 | 15 | 7 | 5 | 3 | 0 |
| Security | TC-200–210 | 11 | 5 | 3 | 1 | 2 |
| Negative | TC-300–312 | 13 | 0 | 6 | 6 | 1 |
| Edge Case | TC-400–416 | 17 | 0 | 2 | 10 | 5 |
| UI State | TC-500–511 | 12 | 0 | 2 | 4 | 6 |
| **Total** | | **82** | **18** | **25** | **25** | **14** |

**Likely defects to confirm first:** TC-312 (a failed booking at the cap deletes an old booking), TC-307 (clear all fails silently), TC-412 (a cancelled booking reappears on Back), TC-413 (bookings for a deleted event linger), TC-403 (seat count rises after a booking) and TC-304 / TC-311 (500s on malformed input).

**Questions for the product owner:** TC-203 (403 versus 404 across users), TC-411 (ref case sensitivity), TC-416 (non-letter ref prefixes) and TC-505 (bookings-page banner).
