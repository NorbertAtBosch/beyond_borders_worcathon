import { test, expect } from '@playwright/test';

async function startChat(page) {
  await page.goto('/');
  await page.getByTestId('chat-input').fill('A trip to Lisbon please');
  await page.getByTestId('chat-send').click();
}

async function answerClarify(page) {
  const form = page.getByTestId('question-form');
  await expect(form).toBeVisible();
  await form.locator('input[type=date]').fill('2027-03-10');
  await form.locator('input[type=number]').fill('2');
  await page.getByTestId('send-answers').click();
}

async function failFirstSearch(page) {
  let failed = false;
  await page.route('**/api/search', async (route) => {
    if (!failed) {
      failed = true;
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'search_failed', message: 'Search failed.' }),
      });
    } else {
      await route.continue();
    }
  });
}

function countSearches(page) {
  const counter = { n: 0 };
  page.on('request', (r) => {
    if (r.url().includes('/api/search')) counter.n++;
  });
  return counter;
}

test.describe('chat and clarification', () => {
  test('clarify, answer, summary, search, results', async ({ page }) => {
    await startChat(page);
    await answerClarify(page);

    await expect(page.getByTestId('result-item').first()).toBeVisible();
    await expect(page.getByTestId('summary')).toContainText('Lisbon');
    await expect(page.getByTestId('search-button')).toHaveCount(0);
    await expect(page.getByTestId('map')).toBeVisible();
    await expect(page.getByTestId('add-to-trip').first()).toBeVisible();
  });

  test('ready turn shows the loading panel at once and searches exactly once', async ({ page }) => {
    const searches = countSearches(page);
    await page.route('**/api/search', async (route) => {
      await new Promise((r) => setTimeout(r, 500));
      await route.continue();
    });
    await startChat(page);
    await answerClarify(page);

    await expect(page.getByTestId('thinking')).toHaveText('Searching for offers…');
    await expect(page.getByTestId('search-button')).toHaveCount(0);
    await expect(page.getByTestId('result-item').first()).toBeVisible();
    expect(searches.n).toBe(1);
    await page.reload();
    await expect(page.getByTestId('result-item').first()).toBeVisible();
    expect(searches.n).toBe(1);
  });

  test('failed search does not loop; Retry re-runs it once', async ({ page }) => {
    const searches = countSearches(page);
    await failFirstSearch(page);
    await startChat(page);
    await answerClarify(page);

    await expect(page.getByTestId('error-banner')).toBeVisible();
    expect(searches.n).toBe(1);
    await page.getByTestId('retry').click();
    await expect(page.getByTestId('result-item').first()).toBeVisible();
    expect(searches.n).toBe(2);
  });

  test('forced error shows banner; Retry succeeds when the error was one-shot', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('chat-input').fill(`__force_error_once__ ${Date.now()}`);
    await page.getByTestId('chat-send').click();
    await expect(page.getByTestId('error-banner')).toContainText(/try again|rephrase/i);
    await page.getByTestId('retry').click();
    await expect(page.getByTestId('error-banner')).toHaveCount(0);
    await expect(page.getByTestId('question-form')).toBeVisible();
  });

  test('persistent error keeps the banner; start over recovers', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('chat-input').fill('__force_error__');
    await page.getByTestId('chat-send').click();
    await expect(page.getByTestId('error-banner')).toBeVisible();
    await page.getByTestId('retry').click();
    await expect(page.getByTestId('error-banner')).toBeVisible();

    await page.getByTestId('start-over').click();
    await expect(page.getByTestId('error-banner')).toHaveCount(0);
    await page.getByTestId('chat-input').fill('Lisbon trip');
    await page.getByTestId('chat-send').click();
    await expect(page.getByTestId('question-form')).toBeVisible();
  });

  test('reload keeps the clarify form; reload after a failed search auto-searches once; reload with results does not search', async ({ page }) => {
    const searches = countSearches(page);
    await failFirstSearch(page);
    await startChat(page);
    await expect(page.getByTestId('question-form')).toBeVisible();
    await page.reload();
    await answerClarify(page);
    await expect(page.getByTestId('error-banner')).toBeVisible();
    expect(searches.n).toBe(1);

    await page.reload();
    await expect(page.getByTestId('result-item').first()).toBeVisible();
    expect(searches.n).toBe(2);

    await page.reload();
    await expect(page.getByTestId('result-item').first()).toBeVisible();
    expect(searches.n).toBe(2);
  });
});
