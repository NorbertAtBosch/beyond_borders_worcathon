import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';

const INDEX = JSON.parse(readFileSync(new URL('../../data/photos/index.json', import.meta.url), 'utf8'));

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
  await expect(img).toHaveAttribute('alt', INDEX.porto.hero.alt);
  await expect(img).toHaveAttribute('loading', 'lazy');
  expect(await img.evaluate((e) => e.naturalWidth)).toBeGreaterThan(0);
  const credit = photo.getByTestId('photo-credit');
  await expect(credit).toContainText(INDEX.porto.hero.licence);
  await expect(credit.locator('a[href*="commons.wikimedia.org"]')).toHaveCount(1);
});

test('Wien and Lisbon trips show bundled photos', async ({ page }) => {
  await seed(page, [trip('w', 'Wien'), trip('l', 'Lisbon')]);
  const photos = page.getByTestId('trip-card').getByTestId('dest-photo');
  await expect(photos).toHaveCount(2);
  for (const p of await photos.all()) await expect(p).toHaveAttribute('data-state', 'photo');
});

test('unknown destination shows a named city tile', async ({ page }) => {
  await seed(page, [trip('a', 'Atlantis')]);
  const photo = page.getByTestId('trip-card').getByTestId('dest-photo');
  await expect(photo).toHaveAttribute('data-state', 'fallback');
  await expect(photo.getByTestId('city-tile')).toHaveText('Atlantis');
  await expect(photo.locator('svg')).toHaveCount(0);
});

test('different unknown cities get different tile hues', async ({ page }) => {
  await seed(page, [trip('a', 'Atlantis'), trip('e', 'El Dorado')]);
  const tiles = page.getByTestId('city-tile');
  await expect(tiles).toHaveCount(2);
  const hues = await tiles.evaluateAll((els) => els.map((e) => e.style.getPropertyValue('--tile-hue')));
  expect(hues[0]).not.toBe('');
  expect(hues[0]).not.toBe(hues[1]);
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
  await expect(page.getByTestId('city-tile')).toBeVisible();
});

test('falls back when the photo API fails', async ({ page }) => {
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.route('**/api/destination-photo?*', (r) => r.fulfill({ status: 502, contentType: 'application/json', body: '{}' }));
  await seed(page, [trip('p', 'Porto')]);
  await expect(page.getByTestId('trip-card').getByTestId('dest-photo')).toHaveAttribute('data-state', 'fallback');
  await expect(page.getByTestId('city-tile')).toBeVisible();
  expect(errors.filter((e) => !/Failed to load resource/.test(e))).toEqual([]);
});

test('trip detail shows photo and credit', async ({ page }) => {
  await seed(page, [trip('p', 'Porto')]);
  await page.getByTestId('trip-open').click();
  const photo = page.locator('[data-testid=trip-detail] [data-testid=dest-photo][data-state=photo]');
  await expect(photo).toBeVisible();
  await expect(photo.getByTestId('photo-credit')).toBeVisible();
});

test('trip detail shows a landmark strip with names and credits', async ({ page }) => {
  await seed(page, [trip('l', 'Lisbon')]);
  await page.getByTestId('trip-open').click();
  const shots = page.getByTestId('trip-detail').getByTestId('landmark-photo');
  await expect(shots.first()).toBeVisible();
  const n = await shots.count();
  expect(n).toBeGreaterThanOrEqual(2);
  expect(n).toBeLessThanOrEqual(3);
  for (const f of await shots.all()) {
    await expect(f.getByTestId('landmark-name')).not.toBeEmpty();
    await expect(f.getByTestId('photo-credit').locator('a[href*="commons.wikimedia.org"]')).toHaveCount(1);
    await expect.poll(() => f.locator('img').evaluate((e) => e.naturalWidth)).toBeGreaterThan(0);
  }
});

test('no landmark strip for an unknown city', async ({ page }) => {
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await seed(page, [trip('a', 'Atlantis')]);
  await page.getByTestId('trip-open').click();
  await expect(page.getByTestId('trip-detail')).toBeVisible();
  await expect(page.getByTestId('landmark-photo')).toHaveCount(0);
  await expect(page.getByTestId('landmark-strip')).toBeHidden();
  expect(errors.filter((e) => !/Failed to load resource/.test(e))).toEqual([]);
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
