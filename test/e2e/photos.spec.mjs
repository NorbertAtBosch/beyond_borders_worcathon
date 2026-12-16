import { test, expect } from '@playwright/test';

const KEY = 'bb.trips.v1';
const trip = (id, destination, startDate = '2027-05-01') => ({
  id, savedAt: '2026-01-01T00:00:00.000Z', status: 'draft', title: destination,
  request: { destination, startDate, endDate: '2027-05-10', travellers: { adults: 2, children: 0 }, interests: [] },
  offers: [
    { id: `${id}-h`, providerId: 'fixture', kind: 'hotel', title: 'Hotel Test', price: { amount: 120, currency: 'EUR' }, location: { name: destination, lat: 41.15, lon: -8.61 }, details: { checkIn: startDate } },
  ],
});

async function seed(page, trips) {
  await page.goto('/#/');
  await page.evaluate(([k, v]) => localStorage.setItem(k, JSON.stringify({ version: 1, trips: v })), [KEY, trips]);
  await page.goto('/#/trips');
  await page.reload();
}

test.beforeEach(async ({ page }) => {
  await page.route('https://tile.openstreetmap.org/**', (r) => r.abort());
});

test('trip card shows destination photo with credit', async ({ page }) => {
  await seed(page, [trip('p', 'Porto')]);
  const photo = page.locator('[data-testid=trip-card] [data-testid=dest-photo]');
  await expect(photo).toHaveAttribute('data-state', 'photo');
  const img = photo.locator('img');
  await expect(img).toHaveAttribute('src', /^\/api\/destination-photo\/image\//);
  await expect(img).toHaveAttribute('alt', 'Photo of Porto');
  await expect(img).toHaveAttribute('loading', 'lazy');
  expect(await img.evaluate((e) => e.naturalWidth)).toBeGreaterThan(0);
  const credit = photo.getByTestId('photo-credit');
  await expect(credit).toContainText('CC0');
  await expect(credit.locator('a[href*="commons.wikimedia.org"]')).toHaveCount(1);
});

test('unknown destination falls back to SVG art', async ({ page }) => {
  await seed(page, [trip('l', 'Lisbon'), trip('a', 'Atlantis')]);
  const cards = page.getByTestId('trip-card');
  await expect(cards).toHaveCount(2);
  const lisbon = cards.filter({ hasText: 'Lisbon' }).getByTestId('dest-photo');
  await expect(lisbon).toHaveAttribute('data-state', 'fallback');
  await expect(lisbon.locator('img[src="assets/art/lisbon.svg"]')).toBeVisible();
  const atlantis = cards.filter({ hasText: 'Atlantis' }).getByTestId('dest-photo');
  await expect(atlantis).toHaveAttribute('data-state', 'fallback');
  await expect(atlantis.locator('svg').first()).toBeVisible();
});

test('skeleton shows while the lookup is loading', async ({ page }) => {
  let release;
  const gate = new Promise((r) => { release = r; });
  await page.route('**/api/destination-photo?*', async (route) => {
    await gate;
    await route.continue();
  });
  await seed(page, [trip('p', 'Porto')]);
  const photo = page.getByTestId('trip-card').getByTestId('dest-photo');
  await expect(photo).toHaveAttribute('data-state', 'loading');
  await expect(photo.locator('.dest-photo__skeleton')).toHaveCount(1);
  await expect(photo).toHaveAttribute('aria-busy', 'true');
  release();
  await expect(photo).toHaveAttribute('data-state', 'photo');
});

test('falls back when the image fails to load', async ({ page }) => {
  await page.route('**/api/destination-photo/image/*', (r) => r.fulfill({ status: 404 }));
  await seed(page, [trip('p', 'Porto')]);
  await expect(page.getByTestId('trip-card').getByTestId('dest-photo')).toHaveAttribute('data-state', 'fallback');
});

test('falls back when the photo API fails', async ({ page }) => {
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.route('**/api/destination-photo?*', (r) => r.fulfill({ status: 502, contentType: 'application/json', body: '{}' }));
  await seed(page, [trip('p', 'Porto')]);
  await expect(page.getByTestId('trip-card').getByTestId('dest-photo')).toHaveAttribute('data-state', 'fallback');
  expect(errors.filter((e) => !/Failed to load resource/.test(e))).toEqual([]);
});

test('trip detail shows photo and credit', async ({ page }) => {
  await seed(page, [trip('p', 'Porto')]);
  await page.getByTestId('trip-open').click();
  const photo = page.locator('[data-testid=trip-detail] [data-testid=dest-photo][data-state=photo]');
  await expect(photo).toBeVisible();
  await expect(photo.getByTestId('photo-credit')).toBeVisible();
});

test('credit links open in a new tab safely', async ({ page }) => {
  await seed(page, [trip('p', 'Porto')]);
  const links = page.getByTestId('trip-card').getByTestId('photo-credit').locator('a');
  await expect(links.first()).toBeVisible();
  for (const a of await links.all()) {
    await expect(a).toHaveAttribute('target', '_blank');
    await expect(a).toHaveAttribute('rel', /noopener/);
  }
});
