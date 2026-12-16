import { test, expect } from '@playwright/test';

const KEY = 'bb.trips.v1';

const trip = (id, destination, startDate, extra = {}) => ({
  id,
  savedAt: '2026-01-01T00:00:00.000Z',
  status: 'draft',
  title: `${destination} ${startDate}`,
  request: {
    destination,
    startDate,
    endDate: '2027-05-10',
    travellers: { adults: 2, children: 0 },
    interests: [],
  },
  offers: [
    {
      id: `${id}-h`,
      providerId: 'fixture',
      kind: 'hotel',
      title: 'Hotel Test',
      price: { amount: 120, currency: 'EUR' },
      location: { name: destination, lat: 38.72, lon: -9.14 },
      details: {},
    },
  ],
  ...extra,
});

async function seed(page, trips) {
  await page.goto('/#/');
  await page.evaluate(
    ([k, v]) => localStorage.setItem(k, JSON.stringify({ version: 1, trips: v })),
    [KEY, trips],
  );
  await page.goto('/#/trips');
  await page.reload();
}

test('empty state', async ({ page }) => {
  await page.goto('/#/trips');
  await expect(page.getByTestId('empty-state')).toHaveText('No trips yet. Plan one on the Search tab.');
});

test('lists trips sorted by start date and survives reload', async ({ page }) => {
  await seed(page, [trip('b', 'Vienna', '2027-09-01'), trip('a', 'Lisbon', '2027-05-01')]);
  const cards = page.getByTestId('trip-card');
  await expect(cards).toHaveCount(2);
  await expect(cards.nth(0)).toContainText('Lisbon');
  await expect(cards.nth(1)).toContainText('Vienna');
  await expect(cards.nth(0)).toContainText('draft');
  await expect(cards.nth(0)).toContainText('120.00 EUR');
  await page.reload();
  await expect(page.getByTestId('trip-card')).toHaveCount(2);
});

test('booked trip shows its reference', async ({ page }) => {
  await seed(page, [
    trip('a', 'Lisbon', '2027-05-01', {
      status: 'booked',
      booking: { reference: 'BB-TEST123', createdAt: '2026-01-01', totals: [{ currency: 'EUR', amount: 120 }] },
    }),
  ]);
  await expect(page.getByTestId('trip-reference')).toHaveText('BB-TEST123');
});

test('delete asks for confirmation: dismiss keeps, accept removes', async ({ page }) => {
  await seed(page, [trip('a', 'Lisbon', '2027-05-01')]);
  const texts = [];
  page.once('dialog', (d) => {
    texts.push(d.message());
    d.dismiss();
  });
  await page.getByTestId('trip-delete').click();
  await expect(page.getByTestId('trip-card')).toHaveCount(1);
  page.once('dialog', (d) => {
    texts.push(d.message());
    d.accept();
  });
  await page.getByTestId('trip-delete').click();
  await expect(page.getByTestId('trip-card')).toHaveCount(0);
  await expect(page.getByTestId('empty-state')).toBeVisible();
  expect(texts).toEqual(['Delete this trip from this browser?', 'Delete this trip from this browser?']);
});

test('open shows detail with a Leaflet map', async ({ page }) => {
  await seed(page, [trip('a', 'Lisbon', '2027-05-01')]);
  await page.getByTestId('trip-open').click();
  await expect(page.getByTestId('trip-detail')).toContainText('Hotel Test');
  await expect(page.getByTestId('map')).toHaveClass(/leaflet-container/);
});

test('corrupt storage shows the reset banner and moves data aside', async ({ page }) => {
  await page.goto('/#/');
  await page.evaluate((k) => localStorage.setItem(k, '{not json'), KEY);
  await page.goto('/#/trips');
  await expect(page.getByTestId('store-notice')).toHaveText('Saved trips could not be read and were reset.');
  await expect(page.getByTestId('empty-state')).toBeVisible();
  const state = await page.evaluate((k) => ({
    main: localStorage.getItem(k),
    aside: Object.keys(localStorage).filter((x) => x.startsWith(`${k}.corrupt-`)),
  }), KEY);
  expect(state.main).toBeNull();
  expect(state.aside).toHaveLength(1);
});

test('Save as draft from results appears on the trips page and survives reload', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('chat-input').fill('A trip to Lisbon please');
  await page.getByTestId('chat-send').click();
  const form = page.getByTestId('question-form');
  await expect(form).toBeVisible();
  await form.locator('input[type=date]').fill('2027-03-10');
  await form.locator('input[type=number]').fill('2');
  await page.getByTestId('send-answers').click();
  await expect(page.getByTestId('result-item').first()).toBeVisible();
  await expect(page.getByTestId('summary')).toBeVisible();

  await page.getByTestId('save-draft').click();
  await expect(page.getByText('Saved as draft.')).toBeVisible();

  await page.goto('/#/trips');
  await page.reload();
  const cards = page.getByTestId('trip-card');
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('Lisbon');
});
