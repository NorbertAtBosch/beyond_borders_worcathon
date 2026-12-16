import { test, expect } from '@playwright/test';
import { goToStep } from './steps.mjs';

async function searchLisbon(page) {
  await page.goto('/');
  await page.getByTestId('chat-input').fill('A trip to Lisbon please');
  await page.getByTestId('chat-send').click();
  const form = page.getByTestId('question-form');
  await expect(form).toBeVisible();
  await form.locator('input[type=date]').fill('2027-03-10');
  await form.locator('input[type=number]').fill('2');
  await page.getByTestId('send-answers').click();
  await expect(page.getByTestId('result-item').first()).toBeVisible();
  await expect(page.getByTestId('summary')).toContainText('Lisbon');
}

test.describe('results map', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('https://tile.openstreetmap.org/**', (r) => r.abort());
  });

  test('renders markers for destination and located offers; click highlights', async ({ page }) => {
    await searchLisbon(page);
    const map = page.getByTestId('map');
    await expect(map.locator('.leaflet-container').or(map)).toBeVisible();
    await expect(map).toHaveClass(/leaflet-container/);

    // Lisbon fixture: 4 hotels + 5 activities have coordinates; flights are not plotted.
    const offerIds = await page
      .getByTestId('result-item')
      .evaluateAll((els) => els.map((e) => e.dataset.offerId).filter((id) => /-(ho|ac)-/.test(id)));
    expect(offerIds.length).toBeGreaterThan(0);
    for (const id of offerIds) {
      await expect(map.locator(`[data-offer-id="${id}"]`)).toHaveCount(1);
    }
    await expect(map.locator('[data-offer-id="destination"]')).toHaveCount(1);
    await expect(map.locator('[data-offer-id]')).toHaveCount(offerIds.length + 1);
    await expect(map.locator('[data-offer-id^="lisbon-fl-"]')).toHaveCount(0);

    const target = offerIds[0];
    await goToStep(page, 'hotel');
    await expect(map).toHaveAttribute('data-step', 'hotel');
    await page.locator(`[data-testid="result-item"][data-offer-id="${target}"]`).click();
    await expect(map.locator('.marker-active')).toHaveCount(1);
    await expect(map.locator(`.marker-active [data-offer-id="${target}"]`)).toHaveCount(1);
  });

  test('geocode failure leaves results and offer markers intact', async ({ page }) => {
    await page.route('**/api/geocode**', (r) =>
      r.fulfill({
        status: 502,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'geocoder_unavailable', message: 'Map search is unavailable right now.' }),
      }),
    );
    await searchLisbon(page);
    const map = page.getByTestId('map');
    await expect(map).toBeVisible();
    // Either the map degrades to a message, or it still plots offers from fixture coordinates.
    await expect(async () => {
      const unavailable = (await map.textContent())?.includes('Map unavailable');
      const markers = await map.locator('[data-offer-id^="lisbon-"]').count();
      expect(unavailable || markers > 0).toBe(true);
    }).toPass();
    await expect(page.getByTestId('result-item').first()).toBeVisible();
    await expect(page.getByTestId('add-to-trip').first()).toBeVisible();
  });

  test('one offer that cannot be geocoded does not take down the other markers', async ({ page }) => {
    const offer = (id, name, extra = {}) => ({
      id, providerId: 'fixture', kind: 'hotel', title: id, price: { amount: 100, currency: 'EUR' },
      location: { name, ...extra }, details: {},
    });
    await page.route('**/api/search', (r) =>
      r.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          offers: [offer('t-unknown', 'Nowhere Hotel Zzyzx'), offer('t-known', 'Lisbon')],
          errors: [],
        }),
      }),
    );
    await searchLisbon(page);
    const map = page.getByTestId('map');
    await expect(map.locator('[data-offer-id="t-known"]')).toHaveCount(1);
    await expect(map.locator('[data-offer-id="t-unknown"]')).toHaveCount(0);
    await expect(map).not.toContainText('Map unavailable');
  });
});
