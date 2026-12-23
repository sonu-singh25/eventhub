// @ts-check
import { expect } from '@playwright/test';

/**
 * Shared login and API helpers for EventHub specs (test strategy §6, B2).
 *
 * Setup and cleanup go through the API, not the UI (strategy anti-patterns A2/A3): each test creates
 * its own events and deletes them afterwards, so specs depend neither on seeded data (the deployed
 * site's static events differ from backend/prisma/seed.js) nor on the UI "Clear all bookings" control.
 */

// The API lives on a separate host from the frontend; override with EVENTHUB_API_URL for localhost runs.
export const API_URL = process.env.EVENTHUB_API_URL ?? 'https://api.eventhub.rahulshettyacademy.com/api';

export const USER_A = { email: 'rahulshetty1@gmail.com', password: 'Magiclife1!' };
export const USER_B = { email: 'rahulshetty1@yahoo.com', password: 'Magiclife1!' };

export const CUSTOMER = { name: 'Booking Flow Tester', email: 'booking.flow@example.com', phone: '9876543210' };

const auth = (token) => ({ Authorization: `Bearer ${token}` });

/** Logs in through the UI and returns the JWT the app stored in localStorage. */
export async function loginViaUi(page, user = USER_A) {
  await page.goto('/login');
  await page.getByPlaceholder('you@email.com').fill(user.email);
  await page.getByLabel('Password').fill(user.password);
  await page.locator('#login-btn').click();
  await expect(page.getByRole('link', { name: /Browse Events/i }).first()).toBeVisible();

  const token = await page.evaluate(() => localStorage.getItem('eventhub_token'));
  expect(token, 'JWT should be stored after login').toBeTruthy();
  return /** @type {string} */ (token);
}

/** DELETE /bookings: removes all of the current user's bookings. */
export async function clearBookingsViaApi(request, token) {
  const res = await request.delete(`${API_URL}/bookings`, { headers: auth(token) });
  expect(res.ok(), `clear bookings failed: ${res.status()}`).toBeTruthy();
}

/** POST /events: creates a user-owned event with a unique title and returns it. */
export async function createEventViaApi(request, token, { titlePrefix, price = 1499, totalSeats = 100 }) {
  const eventDate = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(); // 30 days ahead
  const res = await request.post(`${API_URL}/events`, {
    headers: auth(token),
    data: {
      title:    `${titlePrefix} ${Date.now()}`,
      category: 'Conference',
      venue:    'Playwright Hall',
      city:     'Bangalore',
      eventDate,
      price,
      totalSeats,
    },
  });
  expect(res.status(), `event should be created: ${await res.text()}`).toBe(201);
  return (await res.json()).data;
}

/** DELETE /events/:id: removes a test event; its bookings are deleted by cascade. */
export async function deleteEventViaApi(request, token, eventId) {
  await request.delete(`${API_URL}/events/${eventId}`, { headers: auth(token) });
}

/** GET /events/:id: returns availableSeats as computed for the current user. */
export async function getAvailableSeats(request, token, eventId) {
  const res = await request.get(`${API_URL}/events/${eventId}`, { headers: auth(token) });
  expect(res.ok(), `get event failed: ${res.status()}`).toBeTruthy();
  return (await res.json()).data.availableSeats;
}

/** POST /bookings: creates a booking with the standard test customer and returns it. */
export async function createBookingViaApi(request, token, eventId, quantity = 1) {
  const res = await request.post(`${API_URL}/bookings`, {
    headers: auth(token),
    data: {
      eventId,
      customerName:  CUSTOMER.name,
      customerEmail: CUSTOMER.email,
      customerPhone: CUSTOMER.phone,
      quantity,
    },
  });
  expect(res.status(), `booking should be created: ${await res.text()}`).toBe(201);
  return (await res.json()).data;
}
