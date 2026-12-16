import { test, expect } from '@playwright/test';
import { addOffer, openReview } from './steps.mjs';

const KEY = 'bb.notifications.v1';

function seed(n, extra = {}) {
  const items = Array.from({ length: n }, (_, i) => ({
    id: `seed-${i}`, kind: 'info', title: `Seed ${i}`, body: 'b', read: false, simulated: false,
    createdAt: new Date(Date.now() - i * 1000).toISOString(), facts: [], factsState: 'none', factsSource: null, subject: null, ...extra,
  }));
  return JSON.stringify({ version: 1, items });
}

async function book(page) {
  await page.goto('/');
  await page.getByTestId('chat-input').fill('A trip to Lisbon please');
  await page.getByTestId('chat-send').click();
  const form = page.getByTestId('question-form');
  await expect(form).toBeVisible();
  await form.locator('input[type=date]').fill('2027-03-10');
  await form.locator('input[type=number]').fill('2');
  await page.getByTestId('send-answers').click();
  await expect(page.getByTestId('result-item').first()).toBeVisible();
  for (const id of ['lisbon-fl-1', 'lisbon-ho-1', 'lisbon-ac-1']) {
    await addOffer(page, id);
  }
  await openReview(page);
  await page.getByTestId('book-button').click();
  await page.getByTestId('confirm-booking').click();
  await expect(page.getByTestId('booking-reference')).toBeVisible();
}

const seedStore = (page, value) => page.addInitScript(([k, v]) => { if (!sessionStorage.getItem('seeded')) { localStorage.setItem(k, v); sessionStorage.setItem('seeded', '1'); } }, [KEY, value]);

test.describe('notification bell', () => {
  test('no badge and empty panel on first visit', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('notif-badge')).toBeHidden();
    await page.getByTestId('notif-bell').click();
    await expect(page.getByTestId('notif-bell')).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByTestId('notif-empty')).toHaveText('No notifications yet.');
  });

  test('booking creates Trip booked notification with facts', async ({ page }) => {
    await book(page);
    await expect(page.getByTestId('notif-badge')).toHaveText('1');
    await page.getByTestId('notif-bell').click();
    const item = page.getByTestId('notif-item').first();
    const ref = await page.getByTestId('booking-reference').textContent();
    await expect(item).toContainText('Trip booked');
    await expect(item).toContainText('Lisbon');
    await expect(item).toContainText('2027-03-10');
    await expect(item).toContainText(ref.trim());
    await expect(item).not.toContainText(/simulat/i);
    await expect(item.getByTestId('notif-facts')).toBeVisible();
    await expect(item.getByTestId('notif-facts').locator('li')).toHaveCount(3);
    await expect(item.getByTestId('notif-ai-label')).toHaveText('AI-written');
    await page.reload();
    await page.getByTestId('notif-bell').click();
    await expect(page.getByTestId('notif-item').first()).toContainText('Trip booked');
    await expect(page.getByTestId('notif-facts').first().locator('li')).toHaveCount(3);
  });

  test('60 s timer refresh keeps focus and Escape still works', async ({ page }) => {
    await page.clock.install();
    await seedStore(page, seed(1));
    await page.goto('/');
    const bell = page.getByTestId('notif-bell');
    await bell.click();
    const markRead = page.getByTestId('notif-mark-read');
    await markRead.focus();
    await expect(markRead).toBeFocused();
    await page.clock.runFor(61_000);
    await expect(markRead).toBeFocused();
    await expect(page.locator('time.notif-time').first()).toHaveText(/1 min|minute|m ago/i);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('notif-panel')).toBeHidden();
    await expect(bell).toBeFocused();
  });

  test('facts failure does not break the booking', async ({ page }) => {
    await page.route('**/api/destination-facts', (r) => r.fulfill({ status: 502, contentType: 'application/json', body: '{"error":"agent_failed","message":"x"}' }));
    await book(page);
    await page.getByTestId('notif-bell').click();
    await expect(page.getByTestId('notif-item')).toHaveCount(1);
    await expect(page.getByTestId('notif-facts-pending')).toHaveCount(0);
    await expect(page.getByTestId('notif-facts')).toHaveCount(0);
    await expect(page.getByTestId('booking-error')).toHaveCount(0);
  });

  test('pending state shows while facts load', async ({ page }) => {
    let release;
    const gate = new Promise((res) => { release = res; });
    await page.route('**/api/destination-facts', async (r) => { await gate; await r.continue(); });
    await book(page);
    await page.getByTestId('notif-bell').click();
    await expect(page.getByTestId('notif-facts-pending')).toBeVisible();
    release();
    await expect(page.getByTestId('notif-facts')).toBeVisible();
  });

  test('mark read, mark all, clear', async ({ page }) => {
    await seedStore(page, seed(3));
    await page.goto('/');
    await expect(page.getByTestId('notif-badge')).toHaveText('3');
    await page.getByTestId('notif-bell').click();
    await page.getByTestId('notif-mark-read').first().click();
    await expect(page.getByTestId('notif-badge')).toHaveText('2');
    await page.getByTestId('notif-mark-all').click();
    await expect(page.getByTestId('notif-badge')).toBeHidden();
    await page.getByTestId('notif-clear').click();
    await expect(page.getByTestId('notif-empty')).toBeVisible();
  });

  test('keyboard open and Escape', async ({ page }) => {
    await page.goto('/');
    const bell = page.getByTestId('notif-bell');
    await bell.focus();
    await page.keyboard.press('Enter');
    const panel = page.getByTestId('notif-panel');
    await expect(panel).toBeFocused();
    expect(await bell.getAttribute('aria-controls')).toBe(await panel.getAttribute('id'));
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(bell).toBeFocused();
  });

  test('outside click closes the panel', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('notif-bell').click();
    await expect(page.getByTestId('notif-panel')).toBeVisible();
    await page.mouse.click(5, 400);
    await expect(page.getByTestId('notif-panel')).toBeHidden();
  });

  test('live update on #/trips', async ({ page }) => {
    await page.goto('/#/trips');
    await page.evaluate(() => import('/store/notifications.js').then((m) => m.notify({ title: 'Hello', body: 'x' })));
    await expect(page.getByTestId('notif-badge')).toHaveText('1');
    await expect(page.getByTestId('notif-live')).toContainText('New notification: Hello');
  });

  test('corrupt data shows notice and empty state', async ({ page }) => {
    await seedStore(page, '{not json');
    await page.goto('/');
    await page.getByTestId('notif-bell').click();
    await expect(page.locator('.notif-notice')).toBeVisible();
    await expect(page.getByTestId('notif-empty')).toBeVisible();
  });
});
