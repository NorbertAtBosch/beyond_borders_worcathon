import { test, expect } from '@playwright/test';

const OFFER_IDS = ['lisbon-fl-1', 'lisbon-ho-1', 'lisbon-ac-1'];

async function fillBasketAndBook(page) {
  await page.goto('/');
  await page.getByTestId('chat-input').fill('A trip to Lisbon please');
  await page.getByTestId('chat-send').click();

  const form = page.getByTestId('question-form');
  await expect(form).toBeVisible();
  await form.locator('input[type=date]').fill('2027-03-10');
  await form.locator('input[type=number]').fill('2');
  await page.getByTestId('send-answers').click();

  await expect(page.getByTestId('summary')).toContainText('Lisbon');
  await page.getByTestId('search-button').click();
  await expect(page.getByTestId('result-item').first()).toBeVisible();

  for (const id of OFFER_IDS) {
    await page.locator(`[data-offer-id="${id}"]`).getByTestId('add-to-trip').click();
  }
  await expect(page.getByTestId('basket').locator('li')).toHaveCount(3);

  await page.getByTestId('book-button').click();
  const dialog = page.getByTestId('confirm-dialog');
  await expect(dialog).toBeVisible();
  return dialog;
}

const storedTrips = (page) =>
  page.evaluate(() => {
    const raw = localStorage.getItem('bb.trips.v1');
    return raw ? JSON.parse(raw).trips : [];
  });

test.describe('simulated booking', () => {
  test('dialog shows lines, totals, notice; cancel saves nothing', async ({ page }) => {
    const dialog = await fillBasketAndBook(page);
    await expect(dialog.locator('li')).toHaveCount(3);
    await expect(dialog).toContainText('Total:');
    await expect(dialog).toContainText('EUR');
    await expect(dialog).toContainText('This is a simulation');
    await expect(page.getByTestId('cancel-booking')).toBeFocused();

    await page.getByTestId('cancel-booking').click();
    await expect(dialog).toHaveCount(0);
    expect(await storedTrips(page)).toHaveLength(0);
    await expect(page.getByTestId('booking-reference')).toHaveCount(0);
  });

  test('confirm shows simulated reference and saves a booked trip', async ({ page }) => {
    await fillBasketAndBook(page);
    await page.getByTestId('confirm-booking').click();

    await expect(page.getByTestId('booking-reference')).toHaveText(/^SIM-[A-Z0-9]{6}$/);
    await expect(page.getByTestId('basket')).toContainText('Simulated – no real booking was made');

    const list = await storedTrips(page);
    expect(list).toHaveLength(1);
    expect(list[0].status).toBe('booked');
    expect(list[0].booking.reference).toMatch(/^SIM-[A-Z0-9]{6}$/);
  });

  test('server refuses a bogus confirmation token', async ({ request }) => {
    const res = await request.post('/api/booking/confirm', { data: { confirmToken: 'bogus-token' } });
    expect(res.status()).toBe(409);
    const body = await res.json();
    expect(body.error).toBe('confirmation_required');
  });
});
