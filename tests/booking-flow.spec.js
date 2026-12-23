// @ts-check
import { test, expect } from '@playwright/test';
import {
  CUSTOMER,
  loginViaUi,
  clearBookingsViaApi,
  createEventViaApi,
  deleteEventViaApi,
  getAvailableSeats,
  createBookingViaApi,
} from './helpers/api.js';

/**
 * Booking flow: E2E journeys J1–J3 from docs/test-strategy.md §3.4.
 *
 *   J1  Book → confirmation → View My Bookings → card → detail   (TC-010, TC-001, TC-003; smoke TC-100, TC-103)
 *   J2  Cancel from detail → toast → redirect → empty → old URL  (TC-005, TC-405, TC-301, TC-508; smoke TC-104)
 *   J3  Cancel from a list card; the other booking survives      (TC-004, TC-508)
 *
 * UI paths are relative and resolve against `baseURL` in playwright.config.ts.
 */

const EVENT_PRICE = 1499; // 2 tickets → $2,998

test.describe('Booking flow: critical journeys', () => {

  /** Events created by the current test; deleted afterwards so test data doesn't fill the 6-event sandbox. */
  let createdEventIds = [];
  let authToken = '';

  test.afterEach(async ({ request }) => {
    for (const id of createdEventIds) await deleteEventViaApi(request, authToken, id);
    createdEventIds = [];
    authToken = '';
  });

  // J1: TC-010, TC-001, TC-003 (smoke TC-100, TC-103) ────────────────────────────
  test('J1: booking an event shows a confirmation and the booking appears in the list and detail page', async ({ page, request }) => {
    // -- Step 1: Log in, start with no bookings, create a fresh event --
    const token = authToken = await loginViaUi(page);
    await clearBookingsViaApi(request, token);
    const event = await createEventViaApi(request, token, { titlePrefix: 'Aurora Booking Flow', price: EVENT_PRICE });
    createdEventIds.push(event.id);

    // -- Step 2: Open the event and select 2 tickets --
    await page.goto(`/events/${event.id}`);
    await expect(page.getByRole('heading', { level: 1, name: event.title })).toBeVisible();
    await page.getByRole('button', { name: '+' }).click();
    await expect(page.locator('#ticket-count')).toHaveText('2');

    // -- Step 3: Fill in the customer details and confirm --
    await page.getByLabel('Full Name').fill(CUSTOMER.name);
    await page.getByTestId('customer-email').fill(CUSTOMER.email);
    await page.getByPlaceholder('+91 98765 43210').fill(CUSTOMER.phone);
    await page.locator('.confirm-booking-btn').click();

    // -- Step 4: The confirmation shows a ref starting with the title's first letter, "Aurora…" → "A" (TC-100) --
    await expect(page.getByText('Booking Confirmed!')).toBeVisible();
    const refEl = page.locator('.booking-ref').first();
    await expect(refEl).toHaveText(/^A-[A-Z0-9]{6}$/);
    const bookingRef = (await refEl.textContent())?.trim() ?? '';

    // -- Step 5: Go to My Bookings from the confirmation (TC-010) --
    await page.getByRole('link', { name: 'View My Bookings' }).click();
    await expect(page).toHaveURL(/\/bookings$/);

    // -- Step 6: The card shows the new booking; total is price × quantity (TC-001, TC-103) --
    const card = page.getByTestId('booking-card').filter({ hasText: bookingRef });
    await expect(card).toBeVisible();
    await expect(card).toContainText(event.title);
    await expect(card).toContainText('confirmed');
    await expect(card).toContainText('2 tickets');
    await expect(card).toContainText('$2,998');

    // -- Step 7: Open the detail page (TC-003) --
    await card.getByRole('link', { name: 'View Details' }).click();
    await expect(page).toHaveURL(/\/bookings\/\d+$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(event.title);
    await expect(page.getByRole('navigation').filter({ hasText: bookingRef })).toBeVisible();
    await expect(page.getByText('Customer Details')).toBeVisible();
    await expect(page.getByText(CUSTOMER.name)).toBeVisible();
    await expect(page.getByText('Total Paid')).toBeVisible();
    await expect(page.getByText('$2,998')).toBeVisible();
  });

  // J2: TC-005, TC-405, TC-301, TC-508 (smoke TC-104) ────────────────────────────
  test('J2: cancelling from the detail page redirects, empties the list, restores seats, and the old URL shows not found', async ({ page, request }) => {
    // -- Step 1: Log in, start with no bookings, create an event and record the seat baseline --
    const token = authToken = await loginViaUi(page);
    await clearBookingsViaApi(request, token);
    const event = await createEventViaApi(request, token, { titlePrefix: 'Borealis Booking Flow' });
    createdEventIds.push(event.id);
    const seatsBefore = await getAvailableSeats(request, token, event.id);

    // -- Step 2: Create a 2-ticket booking through the API; seats drop by 2 --
    const booking = await createBookingViaApi(request, token, event.id, 2);
    expect(await getAvailableSeats(request, token, event.id)).toBe(seatsBefore - 2);

    // -- Step 3: Open the booking's detail page from the list --
    await page.goto('/bookings');
    const card = page.getByTestId('booking-card').filter({ hasText: booking.bookingRef });
    await card.getByRole('link', { name: 'View Details' }).click();
    await expect(page).toHaveURL(new RegExp(`/bookings/${booking.id}$`));

    // -- Step 4: Cancel and confirm in the dialog (TC-005) --
    await page.getByRole('button', { name: 'Cancel Booking' }).click();
    await expect(page.getByRole('heading', { name: 'Cancel this booking?' })).toBeVisible();
    await page.getByTestId('confirm-dialog-yes').click();

    // -- Step 5: Toast, redirect and empty state without a reload (TC-005, TC-405, TC-508) --
    await expect(page.getByText('Booking cancelled successfully')).toBeVisible();
    await expect(page).toHaveURL(/\/bookings$/);
    await expect(page.getByText('No bookings yet')).toBeVisible();
    await expect(page.getByTestId('booking-card')).toHaveCount(0);

    // -- Step 6: The user's seats are restored (TC-104) --
    expect(await getAvailableSeats(request, token, event.id)).toBe(seatsBefore);

    // -- Step 7: The old detail URL now shows "Booking not found" (TC-301) --
    await page.goto(`/bookings/${booking.id}`);
    await expect(page.getByText('Booking not found')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: event.title })).toHaveCount(0);
  });

  // J3: TC-004, TC-508 ───────────────────────────────────────────────────────────
  test('J3: cancelling from a list card removes only that booking and stays on the list', async ({ page, request }) => {
    // -- Step 1: Log in, start with no bookings, book two fresh events --
    const token = authToken = await loginViaUi(page);
    await clearBookingsViaApi(request, token);
    const eventA = await createEventViaApi(request, token, { titlePrefix: 'Cancel Me Booking Flow' });
    const eventB = await createEventViaApi(request, token, { titlePrefix: 'Keep Me Booking Flow' });
    createdEventIds.push(eventA.id, eventB.id);
    const toCancel = await createBookingViaApi(request, token, eventA.id, 1);
    const toKeep   = await createBookingViaApi(request, token, eventB.id, 1);

    // -- Step 2: Both bookings are listed --
    await page.goto('/bookings');
    const cards      = page.getByTestId('booking-card');
    const cancelCard = cards.filter({ hasText: toCancel.bookingRef });
    const keepCard   = cards.filter({ hasText: toKeep.bookingRef });
    await expect(cards).toHaveCount(2);

    // -- Step 3: Cancel from the card and confirm --
    await cancelCard.getByTestId('cancel-booking-btn').click();
    await expect(page.getByRole('heading', { name: 'Cancel this booking?' })).toBeVisible();
    await page.getByTestId('confirm-dialog-yes').click();

    // -- Step 4: Toast; still on /bookings; only the other booking remains (TC-004, TC-508) --
    await expect(page.getByText('Booking cancelled successfully')).toBeVisible();
    await expect(page).toHaveURL(/\/bookings$/);
    await expect(cancelCard).toHaveCount(0);
    await expect(keepCard).toBeVisible();
    await expect(keepCard).toContainText(eventB.title);
    await expect(cards).toHaveCount(1);
  });

});
