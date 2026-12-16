import { test, expect } from '@playwright/test';

const flight = (extra = {}) => ({
  id: 'f1', kind: 'flight', providerId: 'fixture', title: 'FRA to LIS', price: { amount: 100, currency: 'EUR' },
  details: { from: 'FRA', to: 'LIS', stops: 0 }, ...extra,
});

async function seed(page, results) {
  const state = {
    conversation: [{ role: 'user', text: 'A trip to Lisbon please' }],
    turn: { kind: 'ready', summary: 'Lisbon' },
    results: { request: { destination: 'Lisbon', startDate: '2027-03-10', endDate: '2027-03-12' }, ...results },
  };
  await page.addInitScript((s) => sessionStorage.setItem('bb.chat.v1', JSON.stringify(s)), state);
  await page.route('https://tile.openstreetmap.org/**', (r) => r.abort());
  await page.goto('/');
}

test('results name the failing provider', async ({ page }) => {
  await seed(page, {
    offers: [flight({ details: { sampleData: true } })],
    errors: [{ providerId: 'google-flights', label: 'Google Flights', code: 'consent_required', message: 'm' }],
    fallback: { providerId: 'fixture', label: 'Sample', kinds: ['flight'], reasons: [] },
  });
  const n = page.getByTestId('provider-notice');
  await expect(n).toContainText('Google Flights');
  await expect(n).toContainText('cookie consent');
});

test('fallback offers carry no sample label', async ({ page }) => {
  await seed(page, {
    offers: [flight({ details: { sampleData: true } })],
    errors: [],
    fallback: { providerId: 'fixture', label: 'Sample', kinds: ['flight'], reasons: [] },
  });
  await expect(page.getByTestId('sample-data-notice')).toHaveCount(0);
  await expect(page.getByTestId('sample-tag')).toHaveCount(0);
  await expect(page.getByTestId('result-item').first()).toBeVisible();
  await expect(page.locator('#view')).not.toContainText(/sample|made-up/i);
});

test('first-run page shows Popular destinations and no simulated wording', async ({ page }) => {
  await page.route('https://tile.openstreetmap.org/**', (r) => r.abort());
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Popular destinations' })).toBeVisible();
  await expect(page.locator('body')).not.toContainText(/simulat|sample/i);
});

test('clean results show no notice', async ({ page }) => {
  await seed(page, { offers: [flight({ providerId: 'google-flights' })], errors: [], fallback: null });
  await expect(page.getByTestId('result-item').first()).toBeVisible();
  await expect(page.getByTestId('provider-notice')).toHaveCount(0);
  await expect(page.getByTestId('sample-data-notice')).toHaveCount(0);
  await expect(page.getByTestId('sample-tag')).toHaveCount(0);
});
