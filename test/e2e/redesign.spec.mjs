import { test, expect } from '@playwright/test';
import { goToStep, addOffer, openReview } from './steps.mjs';

async function toResults(page, { dest = 'Lisbon' } = {}) {
  await page.goto('/');
  await page.getByTestId('chat-input').fill(`A trip to ${dest} please`);
  await page.getByTestId('chat-send').click();
  const form = page.getByTestId('question-form');
  await expect(form).toBeVisible();
  await form.locator('input[type=date]').fill('2027-03-10');
  await form.locator('input[type=number]').fill('2');
  await page.getByTestId('send-answers').click();
  await expect(page.getByTestId('result-item').first()).toBeVisible();
  await expect(page.getByTestId('summary')).toContainText(dest);
}

test.beforeEach(async ({ page }) => {
  await page.route('https://tile.openstreetmap.org/**', (r) => r.abort());
});

test('T-E1 app bar shows mark, Beyond Borders and nav with aria-current', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle('Beyond Borders');
  await expect(page.locator('.appbar .brand img[src="assets/brand/mark.svg"]')).toBeVisible();
  await expect(page.locator('.wordmark')).toHaveText('Beyond Borders');
  await expect(page.getByText('Travel agent prototype')).toHaveCount(0);
  await expect(page.locator('.appnav a[href="#/"]')).toHaveAttribute('aria-current', 'page');
  await page.locator('.appnav a[href="#/trips"]').click();
  await expect(page.locator('.appnav a[href="#/trips"]')).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.appnav a[href="#/"]')).not.toHaveAttribute('aria-current', 'page');
});

test('T-E2 theme toggle switches to dark, persists across reload, and back to light', async ({ page }) => {
  await page.goto('/');
  const toggle = page.getByTestId('theme-toggle');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await toggle.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => localStorage.getItem('bb.theme.v1'))).toBe('dark');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByTestId('theme-toggle')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('theme-toggle').click();
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', 'dark');
  expect(await page.evaluate(() => localStorage.getItem('bb.theme.v1'))).toBe('light');
});

test('T-E3 hero: prompt chip fills chat-input without sending; city tiles show loaded art', async ({ page }) => {
  const agentCalls = [];
  page.on('request', (r) => r.url().includes('/api/agent') && agentCalls.push(r.url()));
  await page.goto('/');
  await expect(page.locator('.search-page')).toHaveAttribute('data-phase', 'hero');
  const chip = page.locator('.firstrun .chip').first();
  const text = await chip.textContent();
  await chip.click();
  await expect(page.getByTestId('chat-input')).toHaveValue(text);
  await expect(page.getByTestId('chat-input')).toBeFocused();
  const tiles = page.locator('.city-tile img');
  await expect(tiles).toHaveCount(3);
  for (let i = 0; i < 3; i += 1) {
    await expect.poll(() => tiles.nth(i).evaluate((e) => e.naturalWidth)).toBeGreaterThan(0);
  }
  expect(agentCalls).toHaveLength(0);
});

test('T-E4 plan stage: native inputs, auto search, exactly one start-over in error state', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('chat-input').fill('A trip to Lisbon please');
  await page.getByTestId('chat-send').click();
  const form = page.getByTestId('question-form');
  await expect(form).toBeVisible();
  await expect(form.locator('input[type=date]')).toHaveCount(1);
  await expect(form.locator('input[type=number]')).toHaveCount(1);
  await form.locator('input[type=date]').fill('2027-03-10');
  await form.locator('input[type=number]').fill('2');
  await page.getByTestId('send-answers').click();
  await expect(page.getByTestId('result-item').first()).toBeVisible();
  await expect(page.getByTestId('summary')).toContainText('Lisbon');

  await page.getByTestId('start-over').click();
  await page.getByTestId('chat-input').fill('__force_error__');
  await page.getByTestId('chat-send').click();
  await expect(page.getByTestId('error-banner')).toBeVisible();
  await expect(page.getByTestId('start-over')).toHaveCount(1);
  await expect(page.getByTestId('error-banner').getByTestId('start-over')).toHaveCount(1);
  await expect(page.getByTestId('retry')).toHaveCount(1);
});

test('T-E5 results: stepper with counts, one step listed, attribution, Added state', async ({ page }) => {
  await toResults(page);
  await expect(page.getByTestId('stepper').locator('.step-node')).toHaveCount(4);
  const counts = await page.locator('.step-count').evaluateAll((els) => els.map((e) => Number(e.dataset.count)));
  expect(counts).toEqual([3, 4, 5, 0]);
  await expect(page.locator('.step-panel:not([hidden]) [data-testid=result-item]')).toHaveCount(counts[0]);
  await expect(page.getByTestId('result-item')).toHaveCount(12);

  await goToStep(page, 'activity');
  await expect(page.getByTestId('step-activity')).toHaveAttribute('aria-current', 'step');
  await expect(page.getByTestId('step-flight')).not.toHaveAttribute('aria-current', /.*/);
  await expect(page.locator('#step-panel-activity')).toBeVisible();
  await page.getByTestId('step-activity').press('Home');
  await expect(page.getByTestId('step-flight')).toHaveAttribute('aria-current', 'step');

  await goToStep(page, 'hotel');
  await expect(page.locator('.step-panel:not([hidden]) .result-item .attribution').first()).toBeVisible();

  const add = page.locator('.step-panel:not([hidden])').getByTestId('add-to-trip').first();
  await add.click();
  await expect(add).toHaveAttribute('data-added', 'true');
  await expect(add).toContainText('Added');
});

for (const theme of ['light', 'dark']) {
  test(`T-E6 map: price pins, marker click selects card, hover links pin, attribution visible (${theme})`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem('bb.theme.v1', t), theme);
    await toResults(page);
    const map = page.getByTestId('map');
    const pin = map.locator('.pin--hotel').first();
    await expect(pin).toHaveText(/€\d+/);
    const id = await pin.getAttribute('data-offer-id');
    await pin.evaluate((e) => e.click()); // pins overlap on the map; click the exact one
    await expect(page.getByTestId('step-hotel')).toHaveAttribute('aria-current', 'step');
    await expect(page.locator(`.result-item[data-offer-id="${id}"]`)).toHaveClass(/is-selected/);
    await expect(map.locator('.marker-active')).toHaveCount(1);
    await page.locator(`.result-item[data-offer-id="${id}"]`).hover();
    await expect(map.locator('.marker-linked')).toHaveCount(1);
    await expect(map.locator('.leaflet-control-attribution')).toBeVisible();
    await expect(map.locator('.leaflet-control-attribution')).toContainText('OpenStreetMap contributors');
    await expect(map.locator('[data-offer-id]').first()).toBeAttached();
  });
}

test('T-E7 booking success shows a BB- reference and no simulated wording', async ({ page }) => {
  await toResults(page);
  for (const id of ['lisbon-fl-1', 'lisbon-ho-1']) await addOffer(page, id);
  await openReview(page);
  await page.getByTestId('book-button').click();
  await page.getByTestId('confirm-booking').click();
  const ok = page.locator('.booking-success');
  await expect(ok.getByTestId('booking-reference')).toHaveText(/^BB-[A-Z0-9]{6}$/);
  await expect(ok.locator('.tag--sim')).toHaveCount(0);
  await expect(ok).not.toContainText(/simulat/i);
  await expect(ok.locator('.sim-note')).toHaveCount(0);
});

test('T-E8 desktop 1440x900: three columns side by side, Book visible without scrolling on Review', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await toResults(page);
  const box = async (sel) => page.locator(sel).first().boundingBox();
  const chat = await box('.chat-col');
  const res = await box('.results-col');
  const map = await box('.map-col');
  expect(chat.x + chat.width).toBeLessThanOrEqual(res.x + 1);
  expect(res.x + res.width).toBeLessThanOrEqual(map.x + 1);
  const next = await page.getByTestId('step-next').boundingBox();
  expect(next.y + next.height).toBeLessThanOrEqual(900);
  await openReview(page);
  const book = await page.getByTestId('book-button').boundingBox();
  expect(book.y + book.height).toBeLessThanOrEqual(900);
});

test('T-E9 mobile 390x844: chat first, List/Map toggle, sticky step bar', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await toResults(page);
  const chat = await page.locator('.chat-col').boundingBox();
  const res = await page.locator('.results-col').boundingBox();
  expect(chat.y).toBeLessThan(res.y);
  await expect(page.locator('.map-col')).toBeHidden();
  await page.getByRole('radio', { name: 'Map' }).click();
  await expect(page.locator('.map-col')).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Map' })).toHaveAttribute('aria-checked', 'true');
  await expect.poll(async () => (await page.getByTestId('map').boundingBox())?.width ?? 0).toBeGreaterThan(300);
  await expect(page.locator('.leaflet-control-zoom')).toBeVisible();
  const mapBox = await page.getByTestId('map').boundingBox();
  expect(mapBox.height).toBeGreaterThan(200);
  await page.getByRole('radio', { name: 'List' }).click();
  await expect(page.getByTestId('result-item').first()).toBeVisible();
  await expect(page.getByTestId('step-next')).toBeInViewport();
  await page.getByTestId('step-next').click();
  await expect(page.getByTestId('step-hotel')).toHaveAttribute('aria-current', 'step');
  await expect(page.locator('#step-panel-hotel')).toBeInViewport();
  await openReview(page);
  await expect(page.getByTestId('book-button')).toBeInViewport();
});

test('T-E10 1024px: single column, no horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await toResults(page);
  const { sw, iw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
  expect(sw).toBeLessThanOrEqual(iw);
  const chat = await page.locator('.chat-col').boundingBox();
  const res = await page.locator('.results-col').boundingBox();
  expect(res.y).toBeGreaterThanOrEqual(chat.y + chat.height - 1);
});

test('T-E10b no results panel', async ({ page }) => {
  await page.route('**/api/search', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ offers: [], errors: [] }) }));
  await page.goto('/');
  await page.getByTestId('chat-input').fill('A trip to Lisbon please');
  await page.getByTestId('chat-send').click();
  const form = page.getByTestId('question-form');
  await form.locator('input[type=date]').fill('2027-03-10');
  await form.locator('input[type=number]').fill('2');
  await page.getByTestId('send-answers').click();
  await expect(page.getByText('Nothing matched this trip')).toBeVisible();
  for (const c of await page.locator('.step-count').evaluateAll((els) => els.map((e) => e.dataset.count))) expect(c).toBe('0');
  await expect(page.getByTestId('step-next')).toBeDisabled();
  await expect(page.getByTestId('step-back')).toBeDisabled();
});

const KEY = 'bb.trips.v1';
const trip = (id, destination, startDate, extra = {}) => ({
  id, savedAt: '2026-01-01T00:00:00.000Z', status: 'draft', title: `${destination} ${startDate}`,
  request: { destination, startDate, endDate: '2027-05-10', travellers: { adults: 2, children: 0 }, interests: [] },
  offers: [
    { id: `${id}-f`, providerId: 'fixture', kind: 'flight', title: 'Flight X', price: { amount: 80, currency: 'EUR' }, details: { departAt: '2027-05-01T08:30' } },
    { id: `${id}-h`, providerId: 'fixture', kind: 'hotel', title: 'Hotel Test', price: { amount: 120, currency: 'EUR' }, location: { name: destination, lat: 38.72, lon: -9.14 }, details: { checkIn: '2027-05-01' } },
    { id: `${id}-a`, providerId: 'wikivoyage', kind: 'activity', title: 'Walk', price: { amount: 10, currency: 'EUR' }, url: 'https://example.com/w', details: { date: '2027-05-02', attribution: 'Source: Wikivoyage contributors' } },
    { id: `${id}-o`, providerId: 'fixture', kind: 'activity', title: 'Undated thing', price: { amount: 5, currency: 'EUR' }, details: {} },
  ],
  ...extra,
});
async function seed(page, trips) {
  await page.goto('/#/');
  await page.evaluate(([k, v]) => localStorage.setItem(k, JSON.stringify({ version: 1, trips: v })), [KEY, trips]);
  await page.goto('/#/trips');
  await page.reload();
}
const booked = { status: 'booked', booking: { reference: 'BB-ABC123', createdAt: '2026-01-01T00:00:00.000Z', totals: [{ currency: 'EUR', amount: 215 }] } };

test('T-E11 trips: filter narrows cards; All restores; Lisbon shows city art', async ({ page }) => {
  await seed(page, [trip('a', 'Lisbon', '2027-05-01', booked), trip('b', 'Porto', '2027-06-01')]);
  const cards = page.getByTestId('trip-card');
  await expect(cards).toHaveCount(2);
  await expect(cards.first().locator('[data-testid=dest-photo][data-state=photo]')).toBeVisible();
  await page.getByRole('radio', { name: 'Booked' }).click();
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('Lisbon');
  await page.getByRole('radio', { name: 'Drafts' }).click();
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('Porto');
  await page.getByRole('radio', { name: 'All' }).click();
  await expect(cards).toHaveCount(2);
});

test('T-E12 trip detail: itinerary by day plus Other items, attribution, map', async ({ page }) => {
  await seed(page, [trip('a', 'Lisbon', '2027-05-01')]);
  await page.getByTestId('trip-open').click();
  const detail = page.getByTestId('trip-detail');
  await expect(detail.locator('.itin-day')).toHaveCount(3);
  await expect(detail.locator('.itin-day h3').last()).toHaveText('Other items');
  await expect(detail.locator('.itin-day h3').first()).toHaveText('Sat 1 May');
  await expect(detail.locator('a.attribution')).toHaveText('Source: Wikivoyage contributors');
  await expect(page.getByTestId('map')).toHaveClass(/leaflet-container/);
});

test('T-E13 a11y: focus ring, stepper roles, reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await toResults(page);
  expect(await page.locator('.btn').first().evaluate((e) => parseFloat(getComputedStyle(e).transitionDuration))).toBeLessThanOrEqual(0.01);
  await page.getByTestId('step-flight').focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  expect(await page.getByTestId('step-flight').evaluate((e) => getComputedStyle(e).boxShadow)).not.toBe('none');
  await expect(page.locator('nav[aria-label="Trip steps"]')).toHaveCount(1);
  await expect(page.locator('[aria-current="step"]')).toHaveCount(1);
  await expect(page.locator('.step-panel:not([hidden])')).toHaveCount(1);
  expect(await page.locator('.stepper-item:nth-child(2)').evaluate((e) => parseFloat(getComputedStyle(e, '::before').transitionDuration))).toBeLessThanOrEqual(0.01);
  await page.getByTestId('chat-input').focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  expect(await page.getByTestId('chat-input').evaluate((e) => getComputedStyle(e).boxShadow)).not.toBe('none');
});

for (const theme of ['light', 'dark']) {
  test(`T-E14 rich surfaces: hero gradient, glass app bar, gradient send button (${theme})`, async ({ page }) => {
    await page.goto('/');
    if (theme === 'dark') {
      await page.getByTestId('theme-toggle').click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    }
    const style = (sel, prop) => page.locator(sel).first().evaluate((e, p) => getComputedStyle(e)[p], prop);
    expect(await style('.search-page[data-phase=hero]', 'backgroundImage')).toContain('gradient');
    const bar = await page.locator('.appbar').evaluate((e) => ({ f: getComputedStyle(e).backdropFilter, b: getComputedStyle(e).backgroundImage }));
    expect(bar.f.includes('blur') || bar.b.includes('gradient')).toBe(true);
    expect(await page.getByTestId('chat-send').evaluate((e) => getComputedStyle(e).backgroundImage)).toContain('linear-gradient');
  });
}

for (const reduced of [false, true]) {
  test(`T-E15 loading skeleton ${reduced ? 'is static under reduced motion' : 'shimmers'}`, async ({ page }) => {
    if (reduced) await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.route('**/api/search', async (r) => { await new Promise((res) => setTimeout(res, 800)); await r.continue(); });
    await page.goto('/');
    await page.getByTestId('chat-input').fill('A trip to Lisbon please');
    await page.getByTestId('chat-send').click();
    const form = page.getByTestId('question-form');
    await expect(form).toBeVisible();
    await form.locator('input[type=date]').fill('2027-03-10');
    await form.locator('input[type=number]').fill('2');
    await page.getByTestId('send-answers').click();
    await expect(page.getByTestId('thinking')).toHaveText('Searching for offers…');
    expect(await page.locator('.skeleton').first().evaluate((e) => getComputedStyle(e).animationName)).toBe(reduced ? 'none' : 'shimmer');
  });
}

test('T-E16 tablet 768 has no horizontal overflow; notification panel inside viewport', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  const noOverflow = async () => {
    const { sw, iw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
    expect(sw).toBeLessThanOrEqual(iw);
  };
  await page.goto('/');
  await expect(page.locator('.search-page')).toHaveAttribute('data-phase', 'hero');
  await noOverflow();
  await page.getByTestId('notif-bell').click();
  const panel = page.getByTestId('notif-panel');
  await expect(panel).toBeVisible();
  const box = await panel.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(768);
  expect(box.y + box.height).toBeLessThanOrEqual(1024);
  await toResults(page);
  await noOverflow();
  await seed(page, [trip('a', 'Lisbon', '2027-05-01', booked), trip('b', 'Porto', '2027-06-01')]);
  await expect(page.getByTestId('trip-card')).toHaveCount(2);
  await noOverflow();
});

test('T-E17 focus is visible on bell and mic button', async ({ page }) => {
  const { installSpeechStub } = await import('./speechStub.mjs');
  await installSpeechStub(page, { noticeAccepted: true });
  await page.goto('/');
  for (const id of ['notif-bell', 'mic-button']) {
    const target = page.getByTestId(id);
    await expect(target).toBeVisible();
    await target.focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    await expect(target).toBeFocused();
    expect(await target.evaluate((e) => getComputedStyle(e).boxShadow)).not.toBe('none');
  }
});

test('T-E18 compact summary shows destination art banner, hidden on mobile', async ({ page }) => {
  await toResults(page);
  const art = page.locator('[data-testid=summary] .summary-art');
  await expect(art).toBeVisible();
  const box = await art.boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(80);
  expect(box.height).toBeLessThanOrEqual(120);
  await expect(art.getByTestId('dest-photo')).toHaveAttribute('data-state', 'photo');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(art).toBeHidden();
});

test('T-E19 trips list and detail show no Simulated tag', async ({ page }) => {
  const ref = { status: 'booked', booking: { reference: 'BB-ABC123', createdAt: '2026-01-01T00:00:00.000Z', totals: [{ currency: 'EUR', amount: 215 }] } };
  await seed(page, [trip('a', 'Lisbon', '2027-05-01', ref)]);
  await expect(page.getByTestId('trip-reference')).toHaveText('BB-ABC123');
  await expect(page.getByTestId('trip-card')).not.toContainText(/simulat/i);
  await page.getByTestId('trip-open').click();
  await expect(page.getByTestId('trip-detail')).toBeVisible();
  await expect(page.getByTestId('trip-detail')).not.toContainText(/simulat/i);
});
