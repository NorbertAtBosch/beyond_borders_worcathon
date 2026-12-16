import { test, expect } from '@playwright/test';

test('request, clarify, search, map, basket, book, confirm, dashboard', async ({ page }) => {
  await page.route('**/tile.openstreetmap.org/**', (route) => route.abort());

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
  await expect(page.getByTestId('map').locator('[data-offer-id]').first()).toBeAttached();

  for (const id of ['lisbon-fl-1', 'lisbon-ho-1']) {
    await page.getByTestId('result-item').and(page.locator(`[data-offer-id="${id}"]`)).getByTestId('add-to-trip').click();
  }
  await expect(page.getByTestId('basket').locator('li')).toHaveCount(2);

  await page.getByTestId('book-button').click();
  await expect(page.getByTestId('confirm-dialog')).toBeVisible();
  await page.getByTestId('confirm-booking').click();
  await expect(page.getByTestId('booking-reference')).toHaveText(/^SIM-[A-Z0-9]{6}$/);
  const reference = await page.getByTestId('booking-reference').innerText();

  await page.goto('/#/trips');
  await page.reload();
  const card = page.getByTestId('trip-card').first();
  await expect(card).toBeVisible();
  await expect(card.getByTestId('trip-status')).toHaveText('booked');
  await expect(card.getByTestId('trip-reference')).toHaveText(reference);
});
