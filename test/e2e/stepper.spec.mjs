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

const node = (page, key) => page.locator(`li.stepper-item[data-step="${key}"]`);
const visibleItems = (page) => page.locator('[data-testid="result-item"]:visible');
const card = (page, id) => page.locator(`.result-item[data-offer-id="${id}"]`);

async function visibleIds(page) {
  return visibleItems(page).evaluateAll((els) => els.map((e) => e.dataset.offerId));
}

test.beforeEach(async ({ page }) => {
  await page.route('https://tile.openstreetmap.org/**', (r) => r.abort());
  await toResults(page);
});

test('shows four steps with option counts and lists only flights first', async ({ page }) => {
  await expect(page.getByTestId('stepper')).toBeVisible();
  const labels = ['Flight', 'Hotel', 'Activities', 'Review & book'];
  const keys = ['flight', 'hotel', 'activity', 'review'];
  await expect(page.locator('li.stepper-item')).toHaveCount(4);
  for (let i = 0; i < 4; i += 1) {
    await expect(page.getByTestId(`step-${keys[i]}`)).toContainText(labels[i]);
  }
  await expect(page.getByTestId('step-flight')).toHaveAttribute('aria-current', 'step');
  const counts = await page.locator('.step-count[data-count]').evaluateAll((els) => els.map((e) => e.dataset.count));
  expect(counts.slice(0, 3)).toEqual(['3', '4', '5']);
  const ids = await visibleIds(page);
  expect(ids).toHaveLength(3);
  for (const id of ids) expect(id).toMatch(/^lisbon-fl-/);
});

test('Next and Back move one step; any step can be clicked at any time', async ({ page }) => {
  await expect(page.getByTestId('step-back')).toBeDisabled();
  await page.getByTestId('step-next').click();
  await expect(page.getByTestId('step-hotel')).toHaveAttribute('aria-current', 'step');
  const ids = await visibleIds(page);
  expect(ids).toHaveLength(4);
  for (const id of ids) expect(id).toMatch(/^lisbon-ho-/);
  await page.getByTestId('step-review').click();
  await expect(page.getByTestId('basket')).toBeVisible();
  await expect(page.getByTestId('step-next')).toBeHidden();
  await page.getByTestId('step-flight').click();
  await expect(page.getByTestId('step-flight')).toHaveAttribute('aria-current', 'step');
  expect((await visibleIds(page)).every((id) => /^lisbon-fl-/.test(id))).toBe(true);
  await page.getByTestId('step-next').click();
  await expect(page.getByTestId('step-hotel')).toHaveAttribute('aria-current', 'step');
  await page.getByTestId('step-back').click();
  await expect(page.getByTestId('step-flight')).toHaveAttribute('aria-current', 'step');
});

test('choosing a flight shows a check and its title and price, and suggests Hotel without moving', async ({ page }) => {
  await addOffer(page, 'lisbon-fl-1');
  const c = card(page, 'lisbon-fl-1');
  const title = (await c.locator('.offer-title').first().textContent()).trim();
  const price = (await c.locator('.price').first().textContent()).trim();
  await expect(node(page, 'flight').locator('.step-dot svg')).toHaveCount(1);
  const choice = node(page, 'flight').getByTestId('step-choice');
  await expect(choice).toContainText(title);
  await expect(choice).toContainText(price);
  await expect(page.getByTestId('step-flight')).toHaveAttribute('aria-current', 'step');
  await expect(page.getByTestId('step-next')).toHaveClass(/is-suggested/);
  await expect(page.getByTestId('step-next')).toHaveText('Next: Hotel');
  await expect(page.getByTestId('step-status')).toContainText('Next: Hotel');
});

test('flight and hotel are single choice, activities multi choice', async ({ page }) => {
  await addOffer(page, 'lisbon-fl-1');
  await addOffer(page, 'lisbon-fl-2');
  await expect(page.locator('[data-testid="add-to-trip"][data-added="true"]:visible')).toHaveCount(1);
  await expect(card(page, 'lisbon-fl-2').getByTestId('add-to-trip')).toHaveAttribute('data-added', 'true');
  const title2 = (await card(page, 'lisbon-fl-2').locator('.offer-title').first().textContent()).trim();
  await expect(node(page, 'flight').getByTestId('step-choice')).toContainText(title2);

  await addOffer(page, 'lisbon-ac-1');
  await addOffer(page, 'lisbon-ac-2');
  await expect(card(page, 'lisbon-ac-1').getByTestId('add-to-trip')).toHaveAttribute('data-added', 'true');
  await expect(card(page, 'lisbon-ac-2').getByTestId('add-to-trip')).toHaveAttribute('data-added', 'true');
  await expect(node(page, 'activity').getByTestId('step-choice')).toHaveText(/^2 selected · /);

  await openReview(page);
  await expect(page.getByTestId('basket').locator('li')).toHaveCount(3);
});

test('switching back keeps every selection and summary', async ({ page }) => {
  await addOffer(page, 'lisbon-fl-1');
  await addOffer(page, 'lisbon-ho-1');
  const hotelTitle = (await card(page, 'lisbon-ho-1').locator('.offer-title').first().textContent()).trim();
  await openReview(page);
  await goToStep(page, 'flight');
  await goToStep(page, 'hotel');
  await expect(card(page, 'lisbon-ho-1').getByTestId('add-to-trip')).toHaveAttribute('data-added', 'true');
  await expect(node(page, 'flight').getByTestId('step-choice')).not.toBeEmpty();
  await expect(node(page, 'hotel').getByTestId('step-choice')).toContainText(hotelTitle);

  await openReview(page);
  await page.getByTestId('basket').locator('li').filter({ hasText: hotelTitle }).locator('.bsk-remove').click();
  await expect(node(page, 'hotel')).toHaveAttribute('data-state', 'todo');
  await expect(node(page, 'hotel').getByTestId('step-choice')).toBeEmpty();
  await expect(page.getByTestId('review-missing')).toContainText('No hotel chosen yet');
});

test('review lets you jump to a missing step', async ({ page }) => {
  await openReview(page);
  const missing = page.getByTestId('review-missing');
  await expect(missing).toContainText('flight');
  await expect(missing).toContainText('hotel');
  await missing.getByRole('button', { name: 'Choose a flight' }).click();
  await expect(page.getByTestId('step-flight')).toHaveAttribute('aria-current', 'step');
  await expect(page.locator('#step-heading-flight')).toBeFocused();
});

test('keyboard: arrows and Home/End move between steps', async ({ page }) => {
  const keys = ['flight', 'hotel', 'activity', 'review'];
  async function expectOnly(key) {
    await expect(page.locator('[aria-current="step"]')).toHaveCount(1);
    await expect(page.getByTestId(`step-${key}`)).toHaveAttribute('aria-current', 'step');
    await expect(page.getByTestId(`step-${key}`)).toBeFocused();
    for (const k of keys) {
      await expect(page.getByTestId(`step-${k}`)).toHaveAttribute('tabindex', k === key ? '0' : '-1');
    }
  }
  await page.getByTestId('step-flight').focus();
  await page.keyboard.press('ArrowRight');
  await expectOnly('hotel');
  await page.keyboard.press('End');
  await expectOnly('review');
  await page.keyboard.press('ArrowRight');
  await expectOnly('flight');
  await page.keyboard.press('ArrowLeft');
  await expectOnly('review');
  await page.keyboard.press('Home');
  await expectOnly('flight');
});

test('map pin on another step opens that step and selects the card', async ({ page }) => {
  const pins = page.getByTestId('map').locator('.pin--activity');
  await expect(pins.first()).toBeAttached();
  const mapIds = page.getByTestId('map').locator('[data-offer-id]');
  await expect(async () => {
    expect(await mapIds.count()).toBeGreaterThanOrEqual(10);
  }).toPass();
  const before = await mapIds.count();
  const id = await pins.first().getAttribute('data-offer-id');
  await pins.first().evaluate((e) => e.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })));
  await expect(page.getByTestId('step-activity')).toHaveAttribute('aria-current', 'step');
  await expect(card(page, id)).toHaveClass(/is-selected/);
  await expect(page.getByTestId('map')).toHaveAttribute('data-step', 'activity');
  expect(await mapIds.count()).toBe(before);
});

test('mobile 390x844: sticky step bar and list/map toggle', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId('step-next')).toBeInViewport();
  await page.getByRole('radio', { name: 'Map' }).click();
  await page.getByRole('radio', { name: 'List' }).click();
  await expect(page.getByTestId('stepper')).toBeVisible();
  await expect(page.getByTestId('result-item').first()).toBeVisible();
  await page.getByTestId('step-next').click();
  await page.getByTestId('step-next').click();
  await expect(page.getByTestId('step-activity')).toHaveAttribute('aria-current', 'step');
  await expect(page.locator('#step-heading-activity')).toBeInViewport();
  // The page-level scrollWidth is inflated by the app bar (outside the stepper; see the reach file),
  // so assert on the results column and everything inside it.
  const wide = await page.evaluate(() => {
    const col = document.querySelector('.results-col');
    const over = [col, ...col.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1 && !e.closest('.visually-hidden'));
    return [col.scrollWidth <= col.clientWidth, over.map((e) => `${e.tagName}.${e.className}`)];
  });
  expect(wide).toEqual([true, []]);
});

test('reduced motion turns step transitions off', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const seconds = (v) => Math.max(...v.split(',').map((s) => {
    const t = s.trim();
    return t.endsWith('ms') ? parseFloat(t) / 1000 : parseFloat(t);
  }));
  const dot = await page.locator('.step-dot').first().evaluate((e) => getComputedStyle(e).transitionDuration);
  const before = await page.locator('.stepper-item').nth(1).evaluate((e) => getComputedStyle(e, '::before').transitionDuration);
  expect(seconds(dot)).toBeLessThanOrEqual(0.01);
  expect(seconds(before)).toBeLessThanOrEqual(0.01);
});
